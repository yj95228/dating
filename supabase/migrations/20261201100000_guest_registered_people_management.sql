-- Introducers manage the people they registered (guest-share my-people,
-- update-my-person, set-my-person-active). The only caller is the service-role
-- guest-share Edge Function after verifying the device-bound pass. RLS on
-- people/matches and the people_public view are intentionally unchanged.

-- 1. When the consent link was first opened (guest-consent 'view').
-- Written once (only while NULL) and only on its own. The consent audit trigger
-- (audit_guest_profile_consent_change, last defined in
-- 20261119053000_separate_management_public_consent.sql) reacts only to changes
-- of secret_nonce, deletion_requested_at, management_agreed,
-- management_consented_at, decision, consented_at and profile_signature; any
-- other update falls through to "return new" without an event. So setting
-- first_viewed_at records no consent event, and it does not touch updated_at,
-- profile_signature or anything approvedPeople/effective()/people_public read.
-- The trigger therefore needs no change.
alter table public.guest_profile_consents
  add column if not exists first_viewed_at timestamptz;
comment on column public.guest_profile_consents.first_viewed_at is
  'First time the consent link was opened (best effort; not consent evidence).';

-- 2. Introducer correction of a person who has not decided yet. Ownership and
-- the pending state are re-checked under row locks so an edit can never land
-- after the person approved or declined; afterwards the profile is theirs.
create or replace function public.update_guest_registered_person(
  p_pass_id uuid,
  p_person_id bigint,
  p_name text,
  p_profile jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pass public.guest_access_passes%rowtype;
  v_person public.people%rowtype;
  v_consent public.guest_profile_consents%rowtype;
begin
  -- Same shape rules as register_guest_person (introducers never set is_direct).
  if p_name is null or p_name <> btrim(p_name)
     or char_length(p_name) not between 1 and 40
     or jsonb_typeof(p_profile) is distinct from 'object'
     or (select array_agg(k order by k collate "C") from jsonb_object_keys(p_profile) as k)
        is distinct from array['gender','height','is_direct','job','location',
                               'public_ideal_type','public_traits','year']
     or coalesce(p_profile->>'gender', '') not in ('male', 'female')
     or p_profile->'is_direct' is distinct from 'false'::jsonb
     or jsonb_typeof(p_profile->'public_ideal_type') is distinct from 'string'
     or jsonb_typeof(p_profile->'public_traits') is distinct from 'string'
     or jsonb_typeof(p_profile->'height') not in ('number', 'null')
     or jsonb_typeof(p_profile->'year') not in ('string', 'null')
     or jsonb_typeof(p_profile->'location') not in ('string', 'null')
     or jsonb_typeof(p_profile->'job') not in ('string', 'null')
  then return jsonb_build_object('error', 'invalid'); end if;

  select * into v_pass from public.guest_access_passes
    where id = p_pass_id for share;
  if not found or v_pass.revoked_at is not null or v_pass.request_id is null
  then return jsonb_build_object('error', 'forbidden'); end if;

  -- Lock order people -> consent, like submit_guest_profile_decision.
  select * into v_person from public.people
    where id = p_person_id and registered_by_pass_id = p_pass_id for update;
  if not found then return jsonb_build_object('error', 'not-found'); end if;
  -- A self registration already carries the person's own decision.
  if v_pass.person_id is not distinct from p_person_id
  then return jsonb_build_object('error', 'decided'); end if;

  select * into v_consent from public.guest_profile_consents
    where person_id = p_person_id for update;
  if not found then return jsonb_build_object('error', 'not-found'); end if;
  if v_consent.decision is distinct from 'pending'
     or v_consent.management_agreed is true
     or v_consent.deletion_requested_at is not null
  then return jsonb_build_object('error', 'decided'); end if;

  update public.people set
    name = p_name,
    gender = p_profile->>'gender',
    year = p_profile->>'year',
    height = (p_profile->>'height')::numeric,
    location = p_profile->>'location',
    job = p_profile->>'job',
    ideal_type = p_profile->>'public_ideal_type',
    note = p_profile->>'public_traits',
    is_direct = false
  where id = p_person_id;

  return jsonb_build_object('person_id', p_person_id, 'updated', true);
end;
$$;
-- The REST endpoint must never be callable with a visitor's anon/JWT key.
revoke all on function public.update_guest_registered_person(uuid,bigint,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.update_guest_registered_person(uuid,bigint,text,jsonb)
  to service_role;
