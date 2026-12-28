CREATE OR REPLACE FUNCTION public.reset_guest_interest_response(p_request_id uuid, p_person_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_status text; v_applicant bigint; v_before text; v_male bigint; v_female bigint;
begin
  select status, applicant_person_id into v_status, v_applicant
    from public.guest_interest_requests where id = p_request_id for update;
  if not found then return jsonb_build_object('error','not-found'); end if;
  if v_status not in ('new','checking') then return jsonb_build_object('error','locked'); end if;
  select response into v_before from public.guest_interest_choices
    where request_id=p_request_id and person_id=p_person_id for update;
  if not found then return jsonb_build_object('error','not-found'); end if;
  if v_before='pending' then return jsonb_build_object('changed',false,'response','pending'); end if;
  update public.guest_interest_choices set response='pending', responded_at=null,
    responded_by=null, responded_by_pass_id=null
    where request_id=p_request_id and person_id=p_person_id;
  if v_before='declined' and v_applicant is not null and v_applicant<>p_person_id then
    select case when a.gender='male' then a.id else b.id end,
           case when a.gender='female' then a.id else b.id end
      into v_male,v_female from public.people a join public.people b on b.id=p_person_id
      where a.id=v_applicant and a.gender<>b.gender;
    -- If another request for the same pair is still declined, its failure remains.
    if v_male is not null and not exists (
      select 1 from public.guest_interest_choices c join public.guest_interest_requests r on r.id=c.request_id
      where c.response='declined' and ((r.applicant_person_id=v_male and c.person_id=v_female)
        or (r.applicant_person_id=v_female and c.person_id=v_male))
    ) then
      delete from public.matches where male_id=v_male and female_id=v_female
        and result='실패' and note='관심 신청 거절 (자동 기록)';
    end if;
  end if;
  return jsonb_build_object('changed',true,'response','pending');
end;
$function$;

revoke all on function public.reset_guest_interest_response(uuid,bigint) from public, anon, authenticated;
grant execute on function public.reset_guest_interest_response(uuid,bigint) to service_role;
