-- production-dashboard.sql  (run once in Supabase > SQL Editor; safe to run again)
-- Real numbers for the "Production" page. Only the MAIN ADMIN can call these.
--
-- Main admin = anyone who has a row in public.admin_roles (the same table support-staff / admin rights come from).
-- Want it to be ONE person only (e.g. the account that receives support mail)? Uncomment the email line below
-- and put that login email in it.

create or replace function public.is_main_admin()
returns boolean
language sql stable security definer set search_path = public, auth as $$
  select exists (select 1 from public.admin_roles a where a.profile_id = auth.uid())
  -- and exists (select 1 from auth.users u where u.id = auth.uid() and lower(u.email) = lower('YOUR-ADMIN-EMAIL'))
$$;

create or replace function public.production_stats()
returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
declare
  r jsonb := '{}'::jsonb;
  n bigint; t timestamptz; arr text[]; s text;
begin
  if not public.is_main_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select count(*) into n from auth.users;
  r := r || jsonb_build_object('users', n);
  select count(*) into n from auth.users where created_at > now() - interval '7 days';
  r := r || jsonb_build_object('users_7d', n);
  select count(*) into n from auth.users where last_sign_in_at > now() - interval '7 days';
  r := r || jsonb_build_object('active_7d', n);

  select count(*) into n from public.family_trees;
  r := r || jsonb_build_object('trees', n);
  select count(*) into n from public.persons
   where coalesce(details->>'deleted', 'false') <> 'true' and coalesce(status, '') <> 'merged';
  r := r || jsonb_build_object('people', n);
  select count(*) into n from public.persons
   where claimed_by is not null and coalesce(details->>'deleted', 'false') <> 'true' and coalesce(status, '') <> 'merged';
  r := r || jsonb_build_object('claimed', n);

  begin
    select count(*) into n from public.support_tickets where status in ('open', 'in_progress');
    r := r || jsonb_build_object('open_tickets', n);
  exception when others then null; end;

  begin
    select max(last_sent_at) into t from public.tree_backup_state;
    r := r || jsonb_build_object('last_backup', t);
  exception when others then null; end;

  -- real RLS check: every table in "public" that has Row Level Security switched OFF
  select coalesce(array_agg(c.relname::text order by c.relname), '{}') into arr
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  r := r || jsonb_build_object('rls_off', to_jsonb(arr));
  select count(*) into n from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relkind = 'r';
  r := r || jsonb_build_object('tables', n);

  select pg_size_pretty(pg_database_size(current_database())) into s;
  r := r || jsonb_build_object('db_size', s);
  return r;
end $$;

revoke execute on function public.is_main_admin()      from public, anon;
revoke execute on function public.production_stats()   from public, anon;
grant  execute on function public.is_main_admin()      to authenticated;
grant  execute on function public.production_stats()   to authenticated;
