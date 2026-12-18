-- username-column.sql  (Supabase SQL Editor me ek baar run karo)
alter table public.profiles add column if not exists username text;
create unique index if not exists profiles_username_key on public.profiles (lower(username));

create or replace function public.username_taken(u text)
returns boolean language sql security definer set search_path = public, auth as $$
  select exists (select 1 from public.profiles where lower(username) = lower(u))
      or exists (select 1 from auth.users where lower(email) = lower(u) || '@users.1infinity.online');
$$;
revoke all on function public.username_taken(text) from public, anon, authenticated;
grant execute on function public.username_taken(text) to service_role;
