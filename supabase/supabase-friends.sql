-- FRIENDS: add by Person ID -> the other person accepts -> both can VIEW each other's timeline and family tree.
-- Run once in Supabase -> SQL Editor, AFTER supabase-person-wall.sql, supabase-wall-media.sql,
-- supabase-wall-location.sql (and supabase-push.sql if you use notifications).
-- Friends get read-only access. Mobile numbers, e-mails and full birth dates are never returned.
-- No existing table, function or policy is changed.

create table if not exists public.friendships (
  id           uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending','accepted')),
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  check (requester_id <> addressee_id)
);
-- one row per pair, whoever asked first
create unique index if not exists friendships_pair on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
alter table public.friendships enable row level security;   -- no policies: only the functions below touch it

create or replace function public.are_friends(p_other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from friendships f where f.status = 'accepted'
    and ((f.requester_id = auth.uid() and f.addressee_id = p_other) or (f.addressee_id = auth.uid() and f.requester_id = p_other)));
$$;

create or replace function public.send_friend_request(p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); target uuid; f friendships;
begin
  if uid is null then raise exception 'Please sign in'; end if;
  select claimed_by into target from persons where upper(person_code) = upper(btrim(p_code)) and claimed_by is not null limit 1;
  if target is null then raise exception 'Is ID par koi account nahi mila'; end if;
  if target = uid then raise exception 'Yeh aapki apni ID hai'; end if;
  select * into f from friendships where (requester_id = uid and addressee_id = target) or (requester_id = target and addressee_id = uid);
  if found then
    if f.status = 'accepted' then raise exception 'Aap pehle se friends hain'; end if;
    if f.requester_id = uid then raise exception 'Request pehle hi bheji ja chuki hai'; end if;
    update friendships set status = 'accepted', decided_at = now() where id = f.id;   -- they had already asked you
    return 'accepted';
  end if;
  if (select count(*) from friendships where requester_id = uid and status = 'pending') >= 30 then
    raise exception 'Bahut saari requests pending hain. Pehle kuchh cancel karein';
  end if;
  insert into friendships (requester_id, addressee_id) values (uid, target);
  return 'pending';
end $$;

create or replace function public.respond_friend_request(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_accept then
    update friendships set status = 'accepted', decided_at = now() where id = p_id and addressee_id = auth.uid() and status = 'pending';
  else
    delete from friendships where id = p_id and addressee_id = auth.uid() and status = 'pending';
  end if;
  if not found then raise exception 'Request not found or already handled'; end if;
end $$;

-- unfriend, or cancel a request you sent
create or replace function public.remove_friend(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from friendships where id = p_id and auth.uid() in (requester_id, addressee_id);
end $$;

-- A sent request shows only the ID you typed, not the person's name, until they accept.
create or replace function public.my_friends() returns table (
  id uuid, status text, incoming boolean, user_id uuid, person_code text, name text, avatar_url text)
language sql stable security definer set search_path = public as $$
  select f.id, f.status, f.addressee_id = auth.uid(), o.uid, pe.person_code,
         case when f.status = 'accepted' or f.addressee_id = auth.uid() then coalesce(pe.full_name, pr.display_name, 'Friend') end,
         case when f.status = 'accepted' or f.addressee_id = auth.uid() then pe.avatar_url end
  from friendships f
  cross join lateral (select case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end as uid) o
  left join profiles pr on pr.id = o.uid
  left join lateral (select person_code, full_name, avatar_url from persons where claimed_by = o.uid limit 1) pe on true
  where auth.uid() in (f.requester_id, f.addressee_id)
  order by f.created_at desc;
$$;

create or replace function public.friend_tree(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_tree uuid; v_focus uuid;
begin
  if not public.are_friends(p_user) then raise exception 'Aap dono friends nahi hain'; end if;
  select id into v_focus from persons where claimed_by = p_user limit 1;
  -- their own tree; if it is empty, the family tree they belong to
  select t.id into v_tree from family_trees t
   cross join lateral (select count(*) n from tree_members m where m.tree_id = t.id) c
   where t.owner_id = p_user or exists (select 1 from tree_members m where m.tree_id = t.id and m.person_id = v_focus)
   order by (t.owner_id = p_user and c.n > 1) desc, c.n desc, t.created_at limit 1;
  if v_tree is null or v_focus is null then raise exception 'Inki tree abhi nahi bani'; end if;
  return jsonb_build_object(
    'focus_person_id', v_focus,
    'persons', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'person_code', p.person_code, 'full_name', p.full_name, 'gender', p.gender, 'status', p.status,
        'avatar_url', p.avatar_url, 'life_status', p.life_status, 'birth_year', extract(year from p.dob)::int,
        'details', jsonb_strip_nulls(jsonb_build_object('dod', p.details->'dod', 'married', p.details->'married', 'marriage', p.details->'marriage'))))
      from tree_members tm join persons p on p.id = tm.person_id
      where tm.tree_id = v_tree and coalesce(p.details->>'deleted', '') <> 'true' and p.status::text <> 'merged'), '[]'::jsonb),
    'relationships', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'person_a_id', r.person_a_id, 'person_b_id', r.person_b_id, 'relationship_type', r.relationship_type))
      from relationships r where r.tree_id = v_tree and coalesce(r.status::text, 'active') <> 'removed'), '[]'::jsonb));
end $$;

-- Timeline = posts on the friend's own wall (newest first).
create or replace function public.friend_timeline(p_user uuid) returns table (
  id uuid, author_name text, body text, created_at timestamptz, media jsonb,
  place_name text, lat double precision, lng double precision, like_count bigint, comment_count bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.are_friends(p_user) then raise exception 'Aap dono friends nahi hain'; end if;
  return query
  select w.id, w.author_name, w.body, w.created_at, w.media, w.place_name, w.lat, w.lng,
    (select count(*) from person_wall_likes l where l.post_id = w.id),
    (select count(*) from person_wall_comments c where c.post_id = w.id)
  from person_wall_posts w join persons p on p.id = w.person_id
  where p.claimed_by = p_user
  order by w.created_at desc limit 100;
end $$;

-- photos / videos on a friend's timeline (added next to the existing family policy)
create or replace function public.can_read_friend_media(p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from person_wall_posts w join persons p on p.id = w.person_id
    where w.media @> jsonb_build_array(jsonb_build_object('path', p_path)) and public.are_friends(p.claimed_by));
$$;
drop policy if exists "wall_media_friend_select" on storage.objects;
create policy "wall_media_friend_select" on storage.objects for select to authenticated
  using (bucket_id = 'wall-media' and public.can_read_friend_media(name));

-- push notification for a new / accepted request (skipped silently if push is not set up)
create or replace function public._push_on_friend() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' then
      perform public.notify_user(new.addressee_id, 'Friend request', 'Aapko ek friend request aayi hai', 'friends');
    elsif new.status = 'accepted' and old.status <> 'accepted' then
      perform public.notify_user(new.requester_id, 'Friend request accept hui', 'Ab aap timeline aur tree dekh sakte hain', 'friends');
    end if;
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists push_on_friend on public.friendships;
create trigger push_on_friend after insert or update on public.friendships for each row execute function public._push_on_friend();

do $$ declare fn text; begin
  foreach fn in array array['are_friends(uuid)','send_friend_request(text)','respond_friend_request(uuid, boolean)','remove_friend(uuid)',
                            'my_friends()','friend_tree(uuid)','friend_timeline(uuid)','can_read_friend_media(text)'] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
  revoke all on function public._push_on_friend() from public, anon, authenticated;
end $$;
