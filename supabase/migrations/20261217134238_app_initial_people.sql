-- Authenticated app startup: one read-only request for the initial people screen.
-- SECURITY INVOKER leaves the existing RLS checks on people and matches intact.
-- The full match history is deliberately not returned: the header needs counts only.
create or replace function public.get_app_bootstrap()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  app_role text;
  people_data jsonb;
  match_stats jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  app_role := case when public.current_user_role() = 'admin' then 'admin' else 'viewer' end;

  if app_role = 'admin' then
    select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at, p.id), '[]'::jsonb)
      into people_data
      from (
        select * from public.people
        order by created_at, id limit 1000
      ) p;
    select jsonb_build_object(
      'total', count(*),
      'success', count(*) filter (where result = '성공'),
      'ongoing', count(*) filter (where result = '진행중')
    ) into match_stats from public.matches;
  else
    select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at, p.id), '[]'::jsonb)
      into people_data
      from (
        select * from public.people_public
        order by created_at, id limit 1000
      ) p;
    match_stats := jsonb_build_object('total', 0, 'success', 0, 'ongoing', 0);
  end if;

  return jsonb_build_object('role', app_role, 'people', people_data, 'matchStats', match_stats);
end;
$$;

revoke all on function public.get_app_bootstrap() from public, anon, authenticated;
grant execute on function public.get_app_bootstrap() to authenticated;
