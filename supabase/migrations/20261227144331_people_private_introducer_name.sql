-- Admin-only attribution. Not part of the disclosed or signed profile.
alter table public.people
  add column if not exists introducer_name text
    check (introducer_name is null or char_length(btrim(introducer_name)) between 1 and 60);
comment on column public.people.introducer_name is
  'Optional administrator-entered introducer name; excluded from people_public and guest profiles.';
