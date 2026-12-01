-- The person who received interest (or the admin on their behalf) answers each
-- choice. Introducers never answer for the people they registered. Written only through the service-role
-- guest-share Edge Function (respond-interest / admin-respond-interest); the
-- admin keeps reading the table through the existing select grant + RLS policy
-- (a table-level SELECT grant also covers these new columns). No client
-- UPDATE grant or policy is added, and matches stay admin-only.

alter table public.guest_interest_choices
  add column if not exists response text not null default 'pending',
  add column if not exists responded_at timestamptz,
  add column if not exists responded_by text,
  add column if not exists responded_by_pass_id uuid
    references public.guest_access_passes(id) on delete set null;

alter table public.guest_interest_choices
  drop constraint if exists guest_interest_choices_response_check;
alter table public.guest_interest_choices
  add constraint guest_interest_choices_response_check check (
    response in ('pending', 'accepted', 'declined')
    and (responded_by is null or responded_by in ('person', 'admin'))
    and ((response = 'pending') = (responded_at is null))
    and ((response = 'pending') = (responded_by is null))
  );

-- received-interests looks choices up by person; the primary key starts with request_id.
create index if not exists guest_interest_choices_person_idx
  on public.guest_interest_choices(person_id);

comment on column public.guest_interest_choices.response is
  'Answer of the chosen person: pending | accepted | declined.';
comment on column public.guest_interest_choices.responded_by is
  'Who answered: person (their own link) or admin.';

-- Atomic answer. The Edge Function already checked that the caller owns
-- p_person_id; ownership is re-checked here for person answers.
-- Same answer again = no change (idempotent). A different answer is allowed
-- until the admin marks the request connected; closed requests are hidden.
create or replace function public.respond_guest_interest(
  p_request_id uuid,
  p_person_id bigint,
  p_response text,
  p_responded_by text,
  p_pass_id uuid
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_choice public.guest_interest_choices%rowtype;
begin
  if coalesce(p_response, '') not in ('accepted', 'declined')
     or coalesce(p_responded_by, '') not in ('person', 'admin')
     or (p_responded_by = 'admin') is distinct from (p_pass_id is null)
  then return jsonb_build_object('error', 'invalid'); end if;

  if p_responded_by = 'person' and not exists (
       select 1 from public.guest_access_passes
       where id = p_pass_id and person_id = p_person_id and revoked_at is null)
  then return jsonb_build_object('error', 'forbidden'); end if;

  -- Hold the request status steady while answering.
  select status into v_status from public.guest_interest_requests
    where id = p_request_id for share;
  if not found or v_status = 'closed'
  then return jsonb_build_object('error', 'not-found'); end if;

  select * into v_choice from public.guest_interest_choices
    where request_id = p_request_id and person_id = p_person_id for update;
  if not found then return jsonb_build_object('error', 'not-found'); end if;

  if v_choice.response = p_response
  then return jsonb_build_object('changed', false, 'response', v_choice.response); end if;
  if v_status = 'connected'
  then return jsonb_build_object('error', 'locked'); end if;

  update public.guest_interest_choices set
    response = p_response,
    responded_at = clock_timestamp(),
    responded_by = p_responded_by,
    responded_by_pass_id = p_pass_id
  where request_id = p_request_id and person_id = p_person_id;

  return jsonb_build_object('changed', true, 'response', p_response);
end;
$$;
revoke all on function public.respond_guest_interest(uuid,bigint,text,text,uuid)
  from public, anon, authenticated;
grant execute on function public.respond_guest_interest(uuid,bigint,text,text,uuid)
  to service_role;
