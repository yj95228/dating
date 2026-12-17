-- Share ownership is separate from the referral source recorded on each request.
alter table public.guest_referrers
  add column if not exists owner_pass_id uuid references public.guest_access_passes(id) on delete cascade;
create unique index if not exists guest_referrers_owner_pass_uidx
  on public.guest_referrers(owner_pass_id) where owner_pass_id is not null;

-- An admin-issued introducer must get the request, pass and share link atomically.
create or replace function public.issue_guest_introducer(
  p_request uuid, p_nonce uuid, p_access_hash text, p_pass uuid,
  p_share uuid, p_share_hash text, p_name text, p_actor uuid
) returns void language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.guest_access_requests
    (id, token_nonce, access_token_hash, visitor_name, applicant_kind, referrer_note, status, reviewed_at, reviewed_by)
    values (p_request, p_nonce, p_access_hash, p_name, 'introducer', '운영자 직접', 'approved', now(), p_actor);
  insert into public.guest_access_passes(id, request_id, access_token_hash)
    values (p_pass, p_request, p_access_hash);
  insert into public.guest_referrers(id, name, invite_token_hash, owner_pass_id)
    values (p_share, p_name, p_share_hash, p_pass);
end;
$$;
revoke all on function public.issue_guest_introducer(uuid,uuid,text,uuid,uuid,text,text,uuid) from public, anon, authenticated;
grant execute on function public.issue_guest_introducer(uuid,uuid,text,uuid,uuid,text,text,uuid) to service_role;
