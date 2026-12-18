-- =====================================================================================
-- Scheduled & activity push notifications. Run ONCE in the Supabase SQL editor,
-- AFTER supabase-push.sql (needs public.notify_user + device_tokens) and supabase-person-wall.sql.
--
--  1) Wall post / comment      -> push to family members (instantly, via trigger)
--  2) Birthday + anniversary   -> daily 08:00 IST  (day-before heads-up + same-day)
--  3) Weekly nudge             -> Sunday 09:00 IST ("profile poora karein" / "tree expand karein" / weekly digest)
--  4) Weekly horoscope ping    -> Monday 08:00 IST (only if DOB + birth time are filled)
--  5) push_prefs               -> a user can switch each kind off (kinds: posts, birthdays, weekly, horoscope)
--
-- Pushes go only to users who have a registered phone (device_tokens). Everything is wrapped so that a
-- failed push never breaks the real action.
-- =====================================================================================

-- ---- 0) per-user switches ---------------------------------------------------------------
create table if not exists public.push_prefs (
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind    text not null check (kind in ('posts', 'birthdays', 'weekly', 'horoscope')),
  enabled boolean not null default true,
  primary key (user_id, kind)
);
alter table public.push_prefs enable row level security;
drop policy if exists "own push prefs" on public.push_prefs;
create policy "own push prefs" on public.push_prefs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.set_push_pref(p_kind text, p_enabled boolean) returns void
language sql security invoker set search_path = public as $$
  insert into public.push_prefs (user_id, kind, enabled) values (auth.uid(), p_kind, p_enabled)
  on conflict (user_id, kind) do update set enabled = excluded.enabled;
$$;
grant execute on function public.set_push_pref(text, boolean) to authenticated;

create or replace function public._push_allowed(p_user uuid, p_kind text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user is not null
     and exists (select 1 from public.device_tokens dt where dt.user_id = p_user)
     and not exists (select 1 from public.push_prefs x where x.user_id = p_user and x.kind = p_kind and x.enabled = false);
$$;
revoke all on function public._push_allowed(uuid, text) from public, anon, authenticated;

-- every app user who has a claimed profile in any tree that contains p_person (author / owner excluded by caller)
create or replace function public._family_users(p_person uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct pc.claimed_by
  from public.tree_members tm
  join public.tree_members tm2 on tm2.tree_id = tm.tree_id
  join public.persons pc on pc.id = tm2.person_id
  where tm.person_id = p_person and pc.claimed_by is not null;
$$;
revoke all on function public._family_users(uuid) from public, anon, authenticated;

-- ---- 1) wall post / comment -> push --------------------------------------------------------
create or replace function public._push_on_wall_post() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid; v_wall_name text; v_title text; n int := 0;
begin
  select full_name into v_wall_name from public.persons where id = new.person_id;
  v_title := coalesce(new.author_name, 'Parivaar') || ' ne post kiya';
  if v_wall_name is not null and v_wall_name is distinct from new.author_name then
    v_title := v_title || ' (' || v_wall_name || ' ki wall par)';
  end if;
  for u in select * from public._family_users(new.person_id) loop
    exit when n >= 100;                                   -- very large families: cap the burst
    continue when u = new.author_id or not public._push_allowed(u, 'posts');
    perform public.notify_user(u, v_title, left(new.body, 110), 'wall');
    n := n + 1;
  end loop;
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_on_wall_post on public.person_wall_posts;
create trigger push_on_wall_post after insert on public.person_wall_posts
  for each row execute function public._push_on_wall_post();

create or replace function public._push_on_wall_comment() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_author uuid;
begin
  select author_id into v_author from public.person_wall_posts where id = new.post_id;
  if v_author is not null and v_author <> new.author_id and public._push_allowed(v_author, 'posts') then
    perform public.notify_user(v_author, coalesce(new.author_name, 'Koi') || ' ne aapki post par comment kiya', left(new.body, 110), 'wall');
  end if;
  return new;
exception when others then return new;
end $$;
drop trigger if exists push_on_wall_comment on public.person_wall_comments;
create trigger push_on_wall_comment after insert on public.person_wall_comments
  for each row execute function public._push_on_wall_comment();

-- ---- 2) birthdays + marriage anniversaries (daily) ----------------------------------------
create or replace function public.push_birthdays() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_off int; v_day date; r record; u uuid; v_when text; n int := 0; v_leap boolean;
begin
  for v_off in 0..1 loop
    v_day  := v_today + v_off;
    v_when := case v_off when 0 then 'Aaj' else 'Kal' end;
    v_leap := to_char(date_trunc('year', v_day) + interval '1 year - 1 day', 'DDD') = '366';

    -- birthdays
    for r in
      select pe.id, pe.full_name, pe.claimed_by
      from public.persons pe
      where pe.dob is not null
        and (to_char(pe.dob, 'MMDD') = to_char(v_day, 'MMDD')
             or (to_char(pe.dob, 'MMDD') = '0229' and to_char(v_day, 'MMDD') = '0228' and not v_leap))
        and coalesce(pe.details->>'deleted', 'false') <> 'true'
        and pe.status is distinct from 'merged'
        and coalesce(pe.details->>'dod', '') = '' and coalesce(pe.details->>'death_date', '') = ''
    loop
      if v_off = 0 and public._push_allowed(r.claimed_by, 'birthdays') then
        perform public.notify_user(r.claimed_by, 'Janmadin mubarak! 🎂', 'FamilyTree parivaar ki taraf se aapko janmadin ki hardik shubhkamnayein 🎉', 'events');
        n := n + 1;
      end if;
      for u in select * from public._family_users(r.id) loop
        continue when u is not distinct from r.claimed_by or not public._push_allowed(u, 'birthdays');
        perform public.notify_user(u, '🎂 ' || v_when || ' ' || coalesce(r.full_name, 'Parivaar ke sadasya') || ' ka janmadin hai',
                                   case v_off when 0 then 'Unhe badhai dene ka mauka na chhodein.' else 'Kal badhai dena na bhoolein.' end, 'events');
        n := n + 1;
      end loop;
    end loop;

    -- marriage anniversaries (date stored in details.marriage.date as YYYY-MM-DD; one push per couple)
    for r in
      select pe.id, pe.full_name,
             (select sp.full_name from public.relationships rl
                join public.persons sp on sp.id = case when rl.person_a_id = pe.id then rl.person_b_id else rl.person_a_id end
               where rl.relationship_type::text = 'spouse' and pe.id in (rl.person_a_id, rl.person_b_id)
                 and coalesce(rl.status::text, '') <> 'removed' limit 1) as spouse_name
      from public.persons pe
      where pe.details->'marriage'->>'date' ~ '^\d{4}-\d{2}-\d{2}$'
        and to_char((pe.details->'marriage'->>'date')::date, 'MMDD') = to_char(v_day, 'MMDD')
        and coalesce(pe.details->>'deleted', 'false') <> 'true'
        and pe.status is distinct from 'merged'
        and coalesce(pe.details->>'dod', '') = '' and coalesce(pe.details->>'death_date', '') = ''
        and not exists (   -- spouse with the same date and a smaller id already covers this couple
          select 1 from public.relationships rl
            join public.persons sp on sp.id = case when rl.person_a_id = pe.id then rl.person_b_id else rl.person_a_id end
           where rl.relationship_type::text = 'spouse' and pe.id in (rl.person_a_id, rl.person_b_id)
             and coalesce(rl.status::text, '') <> 'removed'
             and sp.details->'marriage'->>'date' = pe.details->'marriage'->>'date' and sp.id < pe.id
             and coalesce(sp.details->>'deleted', 'false') <> 'true' and sp.status is distinct from 'merged'
             and coalesce(sp.details->>'dod', '') = '' and coalesce(sp.details->>'death_date', '') = '')
    loop
      for u in select * from public._family_users(r.id) loop
        continue when not public._push_allowed(u, 'birthdays');
        perform public.notify_user(u, '💍 ' || v_when || ' shaadi ki saalgirah',
          coalesce(r.full_name, '') || coalesce(' & ' || r.spouse_name, '') || ' ki anniversary hai. Badhai dein!', 'events');
        n := n + 1;
      end loop;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function public.push_birthdays() from public, anon, authenticated;

-- ---- 3) weekly nudge: complete profile -> expand tree -> weekly digest ------------------------
create or replace function public.push_weekly_nudge() returns int
language plpgsql security definer set search_path = public as $$
declare
  r record; v_missing text[]; v_done int; v_pct int; v_tree_size int; v_posts int; n int := 0;
begin
  for r in
    select pe.id, pe.claimed_by, pe.full_name, pe.gender, pe.dob, pe.avatar_url, pe.mobile, pe.email, pe.details
    from public.persons pe
    where pe.claimed_by is not null and public._push_allowed(pe.claimed_by, 'weekly')
      and coalesce(pe.details->>'deleted', 'false') <> 'true'
  loop
    -- same 10 fields as profileFieldList() in app.js (Name is always counted as done here)
    v_missing := array_remove(array[
      case when coalesce(r.gender, '') = ''                         then 'Gender' end,
      case when r.dob is null                                       then 'Date of birth' end,
      case when coalesce(r.avatar_url, '') = ''                     then 'Photo' end,
      case when coalesce(r.mobile, '') = ''                         then 'Mobile' end,
      case when coalesce(r.email, '') = ''                          then 'Email' end,
      case when coalesce(r.details->>'state', '') = ''              then 'State' end,
      case when coalesce(r.details->>'city', '') = ''               then 'City' end,
      case when coalesce(r.details->>'married', '') = ''            then 'Married' end
    ], null);
    v_done := 10 - coalesce(array_length(v_missing, 1), 0);
    v_pct  := v_done * 10;

    select count(*) into v_tree_size from public.tree_members
      where tree_id = (select tm.tree_id from public.tree_members tm where tm.person_id = r.id limit 1);

    if array_length(v_missing, 1) is not null then
      perform public.notify_user(r.claimed_by, 'Apni profile poori karein 📝',
        'Aapki profile ' || v_pct || '% complete hai. Baaki: ' || array_to_string(v_missing[1:3], ', ')
        || case when array_length(v_missing, 1) > 3 then ' aur ' || (array_length(v_missing, 1) - 3) || ' details' else '' end, 'people');
    elsif v_tree_size < 10 then
      perform public.notify_user(r.claimed_by, 'Apna parivaar badhayein 🌳',
        'Tree mein abhi sirf ' || v_tree_size || ' log hain. Mata-pita, bhai-behen, bachche ya dada-dadi jodein.', 'tree');
    else
      select count(*) into v_posts from public.person_wall_posts w
        where w.created_at > now() - interval '7 days'
          and w.person_id in (select tm.person_id from public.tree_members tm
                              where tm.tree_id in (select tm2.tree_id from public.tree_members tm2 where tm2.person_id = r.id));
      perform public.notify_user(r.claimed_by, 'Is hafte parivaar mein 👨‍👩‍👧‍👦',
        case when v_posts > 0 then v_posts || ' nayi post aayi hain. Dekhiye kisne kya share kiya.'
             else 'Koi nayi post nahi aayi. Aap koi yaad ya photo share karein.' end, 'wall');
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.push_weekly_nudge() from public, anon, authenticated;

-- ---- 4) weekly horoscope ping (the rashi itself is calculated in the app) --------------------
create or replace function public.push_weekly_horoscope() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in
    select pe.claimed_by from public.persons pe
    where pe.claimed_by is not null and pe.dob is not null and coalesce(pe.details->>'birth_time', '') <> ''
      and public._push_allowed(pe.claimed_by, 'horoscope')
  loop
    perform public.notify_user(r.claimed_by, '🔮 Is hafte ka rashifal', 'Aapka weekly horoscope taiyaar hai. Dekhne ke liye tap karein.', 'horoscope');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.push_weekly_horoscope() from public, anon, authenticated;

-- ---- 5) schedules (pg_cron runs in UTC; IST = UTC+5:30) ----------------------------------------
-- Enable first: Dashboard -> Database -> Extensions -> pg_cron (or the line below).
create extension if not exists pg_cron;
select cron.schedule('ft-birthdays',        '30 2 * * *', $$select public.push_birthdays()$$);          -- daily     08:00 IST
select cron.schedule('ft-weekly-nudge',     '30 3 * * 0', $$select public.push_weekly_nudge()$$);       -- Sunday    09:00 IST
select cron.schedule('ft-weekly-horoscope', '30 2 * * 1', $$select public.push_weekly_horoscope()$$);   -- Monday    08:00 IST

-- Test right now (sends real pushes to people with a registered phone):
--   select public.push_birthdays();  select public.push_weekly_nudge();  select public.push_weekly_horoscope();
-- Stop a schedule:  select cron.unschedule('ft-weekly-nudge');
