-- phone-link-guard.sql
-- Run once in Supabase > SQL Editor (after claim-existing-profile.sql).
-- 1) my_phone_conflict(): tells a WhatsApp-OTP user that THEIR verified number is already written on a
--    profile that belongs to a Google/email account, so the app can stop instead of making a 2nd profile.
-- 2) discard_empty_phone_account(): deletes the brand-new, completely empty phone-only account so the
--    number is free to be linked to the old Google account (auth.updateUser({phone}) fails with
--    "phone already registered" while the empty phone account still exists).

create or replace function public.my_phone_conflict()
returns table(person_id uuid, person_code text, full_name text, masked_email text, login_provider text)
language sql stable security definer set search_path = public, auth as $$
  with me as (
    select right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) as ph
    from auth.users where id = auth.uid()
  )
  select p.id, p.person_code, p.full_name,
         case when u.email is null then null
              else left(split_part(u.email, '@', 1), 2) || '***@' || split_part(u.email, '@', 2) end,
         coalesce(u.raw_app_meta_data->>'provider', 'email')
  from persons p
  join auth.users u on u.id = p.claimed_by
  cross join me
  where auth.uid() is not null
    and length(me.ph) = 10
    and p.claimed_by <> auth.uid()
    and right(regexp_replace(coalesce(p.mobile, ''), '\D', '', 'g'), 10) = me.ph
    and coalesce(p.details->>'deleted', 'false') <> 'true'
  limit 3;
$$;

create or replace function public.discard_empty_phone_account()
returns boolean
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in'; end if;
  -- only a phone-only account (no email) that has nothing in it
  if not exists (select 1 from auth.users where id = uid and phone is not null and email is null) then return false; end if;
  if exists (select 1 from persons where claimed_by = uid or created_by = uid) then return false; end if;
  if exists (select 1 from tree_members tm join family_trees ft on ft.id = tm.tree_id where ft.owner_id = uid) then return false; end if;
  delete from family_trees where owner_id = uid;
  delete from profiles where id = uid;
  delete from auth.users where id = uid;
  return true;
end $$;

revoke execute on function public.my_phone_conflict()            from public, anon;
revoke execute on function public.discard_empty_phone_account()  from public, anon;
grant  execute on function public.my_phone_conflict()            to authenticated;
grant  execute on function public.discard_empty_phone_account()  to authenticated;
