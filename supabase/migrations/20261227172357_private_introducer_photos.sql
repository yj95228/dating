insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('introducer-photos','introducer-photos',false,786432,array['image/jpeg']::text[])
on conflict (id) do nothing;
create policy "admin_read_introducer_photos" on storage.objects for select to authenticated
using (bucket_id='introducer-photos' and (select public.is_admin()));
create policy "admin_delete_introducer_photos" on storage.objects for delete to authenticated
using (bucket_id='introducer-photos' and (select public.is_admin()));
CREATE OR REPLACE FUNCTION public.append_guest_introducer_photo(p_pass_id uuid, p_person_id bigint, p_path text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_pass public.guest_access_passes%rowtype;
  v_person public.people%rowtype;
  v_consent public.guest_profile_consents%rowtype;
  v_ref text;
begin
  if p_path is null or p_path !~ ('^' || p_person_id::text || '/[0-9a-f-]{36}[.]jpg$')
  then return jsonb_build_object('error','invalid'); end if;
  select * into v_pass from public.guest_access_passes where id=p_pass_id for share;
  if not found or v_pass.revoked_at is not null or v_pass.request_id is null
    or not exists (select 1 from public.guest_access_requests r where r.id=v_pass.request_id
      and r.status='approved' and r.applicant_kind='introducer' and r.access_token_hash=v_pass.access_token_hash)
  then return jsonb_build_object('error','forbidden'); end if;
  -- Same people -> consent lock order as existing introducer edits.
  select * into v_person from public.people where id=p_person_id and registered_by_pass_id=p_pass_id for update;
  if not found then return jsonb_build_object('error','not-found'); end if;
  if v_person.status is distinct from '활성' or v_pass.person_id is not distinct from p_person_id
  then return jsonb_build_object('error','decided'); end if;
  select * into v_consent from public.guest_profile_consents where person_id=p_person_id for update;
  if not found or v_consent.decision is distinct from 'pending' or v_consent.management_agreed is true
    or v_consent.deletion_requested_at is not null
  then return jsonb_build_object('error','decided'); end if;
  v_ref := 'private-photo:' || p_path;
  if v_ref = any(coalesce(v_person.photos, array[]::text[]))
  then return jsonb_build_object('updated',true); end if;
  if (select count(*) from unnest(coalesce(v_person.photos,array[]::text[])) as photo where photo like 'private-photo:%') >= 3
  then return jsonb_build_object('error','limit'); end if;
  if not exists (select 1 from storage.objects where bucket_id='introducer-photos' and name=p_path)
  then return jsonb_build_object('error','invalid'); end if;
  update public.people set photos=array_append(coalesce(photos,array[]::text[]),v_ref) where id=p_person_id;
  return jsonb_build_object('updated',true);
end;
$function$;

revoke all on function public.append_guest_introducer_photo(uuid,bigint,text) from public, anon, authenticated;
grant execute on function public.append_guest_introducer_photo(uuid,bigint,text) to service_role;
