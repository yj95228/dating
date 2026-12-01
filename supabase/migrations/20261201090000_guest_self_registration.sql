-- Approved, browser-bound request visitors may register people without another
-- admin approval. The only caller is the service-role guest-share Edge Function,
-- which verifies the device-bound pass first. RLS on people/matches and the
-- people_public view are intentionally unchanged.

-- 1. Ownership of visitor-registered people. NULL means registered by the admin.
alter table public.people
  add column if not exists registered_by_pass_id uuid
    references public.guest_access_passes(id) on delete set null;
create index if not exists people_registered_by_pass_idx
  on public.people(registered_by_pass_id) where registered_by_pass_id is not null;
comment on column public.people.registered_by_pass_id is
  'guest_access_passes.id of the approved visitor who registered this person; NULL = admin.';

-- 2. A request pass may now also point at the person its holder registered as
-- themself. Authorization of such a pass stays with the approved request; the
-- consent nonce remains exclusive to person-only (consent-link) passes, whose
-- key is derived from it and which guest-consent invalidates by rotating it.
alter table public.guest_access_passes
  drop constraint if exists guest_access_pass_owner;
alter table public.guest_access_passes
  add constraint guest_access_pass_owner check (
    (request_id is not null and consent_nonce is null) or
    (request_id is null and person_id is not null and consent_nonce is not null)
  );
-- A person can be "self" for at most one request pass.
create unique index if not exists guest_access_passes_request_person_idx
  on public.guest_access_passes(person_id)
  where request_id is not null and person_id is not null;

-- guest_access_passes.person_id cascades on person deletion. That is right for
-- consent-link passes, but deleting a self-registered profile must not delete
-- the visitor's approved request pass (and its browsers); only unlink it.
create or replace function public.unlink_request_pass_person()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.guest_access_passes set person_id = null
  where person_id = old.id and request_id is not null;
  return old;
end;
$$;
revoke all on function public.unlink_request_pass_person() from public, anon, authenticated;
drop trigger if exists people_unlink_request_pass on public.people;
create trigger people_unlink_request_pass
before delete on public.people
for each row execute function public.unlink_request_pass_person();

-- 3. Atomic registration. Kind and ownership come from the locked pass and its
-- request, never from the caller; p_expected_kind only guards against the
-- Edge Function having validated the input for a different kind.
create or replace function public.register_guest_person(
  p_pass_id uuid,
  p_expected_kind text,
  p_name text,
  p_profile jsonb,
  p_decision text,
  p_profile_signature text,
  p_consent_version text,
  p_management_version text,
  p_management_summary jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pass public.guest_access_passes%rowtype;
  v_request public.guest_access_requests%rowtype;
  v_person public.people%rowtype;
  v_kind text;
  v_count integer;
  v_profile jsonb;
  v_now timestamptz := clock_timestamp();
begin
  -- Shape of the public profile: exactly the fields guest-share signs.
  if coalesce(p_expected_kind, '') not in ('self', 'other')
     or p_name is null or p_name <> btrim(p_name)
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

  -- Consent choices: self = the same states guest-consent 'decide' can reach
  -- (management consent always, disclosure optional); other = none at all.
  if p_expected_kind = 'self' and (
       coalesce(p_decision, '') not in ('approved', 'declined')
       or (p_decision = 'approved') is distinct from (p_profile_signature is not null)
       or (p_profile_signature is not null and p_profile_signature !~ '^[0-9a-f]{64}$')
       or p_consent_version is distinct from 'guest-profile-v4'
       or p_management_version is distinct from 'guest-management-v1'
       or jsonb_typeof(p_management_summary) is distinct from 'object')
  then return jsonb_build_object('error', 'invalid'); end if;
  if p_expected_kind = 'other' and (p_decision is not null
       or p_profile_signature is not null or p_management_summary is not null)
  then return jsonb_build_object('error', 'invalid'); end if;

  -- Serialize every registration of one pass. In READ COMMITTED each later
  -- statement takes a new snapshot, so the count below sees rows committed by
  -- a concurrent registration that held this lock first.
  select * into v_pass from public.guest_access_passes
    where id = p_pass_id for update;
  if not found or v_pass.revoked_at is not null or v_pass.request_id is null
  then return jsonb_build_object('error', 'forbidden'); end if;
  select * into v_request from public.guest_access_requests
    where id = v_pass.request_id for share;
  if not found or v_request.status is distinct from 'approved'
     or v_request.access_token_hash is distinct from v_pass.access_token_hash
  then return jsonb_build_object('error', 'forbidden'); end if;
  v_kind := case v_request.applicant_kind
    when 'candidate' then 'self' when 'introducer' then 'other' end;
  if v_kind is null or v_kind is distinct from p_expected_kind
  then return jsonb_build_object('error', 'kind-changed'); end if;

  select count(*) into v_count from public.people
    where registered_by_pass_id = p_pass_id;
  if v_kind = 'self' and (v_pass.person_id is not null or v_count >= 1)
  then return jsonb_build_object('error', 'already-registered'); end if;
  if v_kind = 'other' and v_count >= 20
  then return jsonb_build_object('error', 'limit'); end if;

  insert into public.people (
    name, gender, year, height, location, job, ideal_type, note,
    photos, status, is_direct, registered_by_pass_id
  ) values (
    p_name, p_profile->>'gender', p_profile->>'year',
    (p_profile->>'height')::numeric, p_profile->>'location', p_profile->>'job',
    p_profile->>'public_ideal_type', p_profile->>'public_traits',
    array[]::text[], '활성', false, p_pass_id
  ) returning * into v_person;

  -- The stored row must reproduce the profile the Edge Function signed, in the
  -- same shape submit_guest_profile_decision and people_public use; otherwise
  -- roll everything back instead of keeping an unlisted, mismatched consent.
  v_profile := jsonb_build_object(
    'gender', v_person.gender, 'year', v_person.year,
    'height', v_person.height::double precision,
    'location', v_person.location, 'job', v_person.job,
    'is_direct', coalesce(v_person.is_direct, false),
    'public_ideal_type', coalesce(v_person.ideal_type, ''),
    'public_traits', coalesce(v_person.note, '')
  );
  if v_profile is distinct from p_profile then
    raise exception 'register_guest_person: stored profile differs from signed profile'
      using errcode = 'P0001';
  end if;

  -- Same initial row as guest-consent 'admin-link' (pending, fresh secret
  -- nonce); the audit trigger records 'issued'.
  insert into public.guest_profile_consents (person_id) values (v_person.id);

  if v_kind = 'self' then
    -- Same values as guest-consent 'decide' with approved/declined; the audit
    -- trigger records 'approved' or 'management-only' exactly as it would there.
    update public.guest_profile_consents set
      management_agreed = true,
      management_consented_at = v_now,
      management_consent_version = p_management_version,
      management_snapshot = p_management_summary,
      deletion_requested_at = null,
      decision = p_decision,
      profile_signature = p_profile_signature,
      consent_snapshot = case when p_decision = 'approved' then p_profile else null end,
      consent_version = p_consent_version,
      consented_at = case when p_decision = 'approved' then v_now else null end,
      decided_at = v_now,
      updated_at = v_now
    where person_id = v_person.id;
    -- Same link and same pass: only the person identity is attached.
    update public.guest_access_passes set person_id = v_person.id
    where id = p_pass_id;
  end if;

  return jsonb_build_object('person_id', v_person.id, 'kind', v_kind,
    'registered_count', v_count + 1);
end;
$$;
-- The REST endpoint must never be callable with a visitor's anon/JWT key.
revoke all on function public.register_guest_person(
  uuid,text,text,jsonb,text,text,text,text,jsonb
) from public, anon, authenticated;
grant execute on function public.register_guest_person(
  uuid,text,text,jsonb,text,text,text,text,jsonb
) to service_role;
