-- DEBATR database: the rules. Every move the page makes goes through one of the
-- public debatr_* functions at the bottom half of this file. Safe to re-run.

-- ---------------------------------------------------------------------------
-- Private helpers (schema debatr, not reachable from the page)
-- ---------------------------------------------------------------------------

create or replace function debatr.mirror(p_tier text) returns text language sql immutable as $$
  select case p_tier when 'favorite' then 'dog' when 'lean_favorite' then 'lean_dog'
                     when 'lean_dog' then 'lean_favorite' when 'dog' then 'favorite' else 'tossup' end
$$;

create or replace function debatr.week_start() returns timestamptz language sql stable as $$
  select date_trunc('week', now() at time zone 'America/New_York') at time zone 'America/New_York'
$$;

create or replace function debatr.clean(p text) returns text language sql immutable as $$
  select btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'))
$$;

-- Returns null when the text is fine, or the reason it is refused.
create or replace function debatr.text_problem(p text) returns text language plpgsql stable as $$
declare n text; n2 text;
begin
  n := lower(p);
  if n ~ '(https?:|www\.|\m[a-z0-9-]+\.(com|net|org|io|gg|xyz|tv|app|dev|info|biz|link|site)\M)' then
    return 'No links. Say it in your own words.';
  end if;
  n2 := translate(n, '@$013457', 'asoieast');
  if exists (select 1 from debatr.blocked b where b.pattern is not null and (n ~ b.pattern or n2 ~ b.pattern)) then
    return 'A slur, a threat or a personal attack does not get a podium. Rewrite it.';
  end if;
  return null;
end $$;

create or replace function debatr.nick_problem(p text) returns text language plpgsql stable as $$
declare s debatr.settings; compact text;
begin
  select * into s from debatr.settings;
  if char_length(p) < s.nick_min or char_length(p) > s.nick_max then
    return format('A nickname is %s to %s characters.', s.nick_min, s.nick_max);
  end if;
  if p !~ '^[A-Za-z0-9]([A-Za-z0-9 _.-]*[A-Za-z0-9])?$' then
    return 'Letters, numbers, spaces, dots, dashes and underscores only.';
  end if;
  compact := regexp_replace(translate(lower(p), '@$013457', 'asoieast'), '[^a-z]', '', 'g');
  if char_length(regexp_replace(lower(p), '[^a-z0-9]', '', 'g')) < s.nick_min then
    return format('A nickname needs at least %s letters or numbers.', s.nick_min);
  end if;
  if compact ~ '^(bot|admin|house|debatr|moderator|referee)' then
    return 'That name is reserved.';
  end if;
  if debatr.text_problem(p) is not null
     or exists (select 1 from debatr.blocked b where b.plain is not null and position(b.plain in compact) > 0) then
    return 'That name does not get a seat.';
  end if;
  return null;
end $$;

create or replace function debatr.need_seat() returns debatr.seats language plpgsql as $$
declare st debatr.seats;
begin
  if auth.uid() is null then raise exception 'Sit down first.'; end if;
  select * into st from debatr.seats where uid = auth.uid();
  if not found then raise exception 'Sit down first.'; end if;
  if st.removed then raise exception 'This seat was removed.'; end if;
  return st;
end $$;

create or replace function debatr.check_room(p_uid uuid) returns void language plpgsql as $$
declare s debatr.settings; n int;
begin
  select * into s from debatr.settings;
  select count(*) into n from debatr.bouts
   where (l_seat = p_uid or r_seat = p_uid) and status in ('open', 'matched', 'live');
  if n >= s.max_open_bouts then
    raise exception 'You hold % bouts already. Finish or leave one first.', n;
  end if;
end $$;

create or replace function debatr.walk_penalty(p_uid uuid, p_bout bigint) returns void language plpgsql as $$
declare s debatr.settings; cur int; pen int;
begin
  select * into s from debatr.settings;
  select rank into cur from debatr.seats where uid = p_uid for update;
  pen := least(s.mystery_walk_penalty, cur);
  update debatr.seats set rank = rank - pen where uid = p_uid;
  insert into debatr.events (uid, bout_id, kind, delta) values (p_uid, p_bout, 'walk', -pen);
end $$;

-- Close a bout and move the rank. p_win: 'l', 'r' or null (draw). p_how: votes, timeout, forfeit.
create or replace function debatr.settle(p_id bigint, p_win text, p_how text) returns void language plpgsql as $$
declare s debatr.settings; b debatr.bouts; margin int;
        w_uid uuid; x_uid uuid; w_tier text; x_tier text; dw int; dx int; cur int;
begin
  select * into s from debatr.settings;
  select * into b from debatr.bouts where id = p_id for update;
  if b.status not in ('live', 'voting') then return; end if;

  if p_win is null then
    update debatr.bouts set status = 'closed', winner = null, result = 'draw',
           closed_at = now(), turn_deadline = null where id = p_id;
    update debatr.seats set draws = draws + 1 where uid in (b.l_seat, b.r_seat);
    return;
  end if;

  if p_win = 'l' then w_uid := b.l_seat; x_uid := b.r_seat; w_tier := b.l_tier; x_tier := b.r_tier;
  else                w_uid := b.r_seat; x_uid := b.l_seat; w_tier := b.r_tier; x_tier := b.l_tier; end if;

  -- A forfeit counts as a clean sweep of the vote.
  margin := case when p_how = 'forfeit' then s.votes_to_close else abs(b.l_votes - b.r_votes) end;
  dw := round(margin * s.rank_k * (s.weights -> w_tier ->> 'win')::numeric);
  dx := round(margin * s.rank_k * (s.weights -> x_tier ->> 'loss')::numeric);
  select rank into cur from debatr.seats where uid = x_uid for update;
  dx := least(dx, cur);

  update debatr.seats set rank = rank + dw, wins = wins + 1 where uid = w_uid;
  update debatr.seats set rank = rank - dx, losses = losses + 1,
         forfeits = forfeits + (case when p_how = 'forfeit' then 1 else 0 end) where uid = x_uid;
  insert into debatr.events (uid, bout_id, kind, delta) values (w_uid, p_id, 'win', dw), (x_uid, p_id, 'loss', -dx);

  if p_how <> 'forfeit' then
    insert into debatr.events (uid, bout_id, kind, delta)
    select v.uid, p_id, 'crowd', s.crowd_points from debatr.votes v where v.bout_id = p_id and v.side = p_win;
  end if;

  update debatr.bouts set status = 'closed', winner = p_win, result = p_how,
         l_delta = case when p_win = 'l' then dw else -dx end,
         r_delta = case when p_win = 'r' then dw else -dx end,
         closed_at = now(), turn_deadline = null
   where id = p_id;
end $$;

-- Clocks and deadlines are enforced here; every public function calls it first.
create or replace function debatr.sweep() returns void language plpgsql as $$
declare s debatr.settings; b record;
begin
  select * into s from debatr.settings;
  for b in select id, turn_no from debatr.bouts where status = 'live' and turn_deadline < now() loop
    perform debatr.settle(b.id, case when b.turn_no % 2 = 0 then 'r' else 'l' end, 'forfeit');
  end loop;
  for b in select id, l_votes, r_votes from debatr.bouts where status = 'voting' and vote_deadline < now() loop
    perform debatr.settle(b.id, case when b.l_votes > b.r_votes then 'l' when b.r_votes > b.l_votes then 'r' else null end, 'timeout');
  end loop;
  update debatr.bouts set status = 'expired', closed_at = now()
   where status = 'open' and created_at < now() - make_interval(days => s.open_bout_days);
  update debatr.bouts set status = 'expired', closed_at = now()
   where status = 'matched' and matched_at < now() - make_interval(hours => s.unstarted_hours);
end $$;

create or replace function debatr.side_json(p_label text, p_tier text, p_seat uuid, p_mystery boolean, p_seen timestamptz)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'label', p_label, 'tier', p_tier,
    'tier_label', s.weights -> p_tier ->> 'label',
    'win', (s.weights -> p_tier ->> 'win')::numeric,
    'loss', (s.weights -> p_tier ->> 'loss')::numeric,
    'nick', st.nick, 'rank', st.rank, 'mystery', p_mystery,
    'here', p_seen is not null and p_seen > now() - make_interval(secs => s.presence_seconds))
  from debatr.settings s left join debatr.seats st on st.uid = p_seat
$$;

create or replace function debatr.bout_json(b debatr.bouts, p_uid uuid, p_turns boolean) returns jsonb
language plpgsql stable as $$
declare s debatr.settings; mine text; my_vote text; j jsonb; show_split boolean;
begin
  select * into s from debatr.settings;
  mine := case when p_uid is null then null when p_uid = b.l_seat then 'l' when p_uid = b.r_seat then 'r' end;
  if p_uid is not null then select v.side into my_vote from debatr.votes v where v.bout_id = b.id and v.uid = p_uid; end if;
  -- The split stays sealed until you have voted or the bout is closed, so the room is not led.
  show_split := b.status = 'closed' or my_vote is not null;
  j := jsonb_build_object(
    'id', b.id, 'topic', b.topic, 'topic_name', (select name from debatr.topics where slug = b.topic),
    'claim', case when b.hidden then null else b.claim end, 'hidden', b.hidden, 'status', b.status,
    'l', debatr.side_json(b.l_label, b.l_tier, b.l_seat, b.l_mystery, b.l_seen),
    'r', debatr.side_json(b.r_label, b.r_tier, b.r_seat, b.r_mystery, b.r_seen),
    'mine', mine, 'house', b.claim_id is not null,
    'rounds', coalesce(b.rounds, s.rounds), 'turn_seconds', coalesce(b.turn_seconds, s.turn_seconds),
    'turn_no', b.turn_no, 'turn_side', case when b.status = 'live' then case when b.turn_no % 2 = 0 then 'l' else 'r' end end,
    'turn_deadline', b.turn_deadline,
    'created_at', b.created_at, 'started_at', b.started_at, 'ended_at', b.ended_at,
    'vote_deadline', b.vote_deadline, 'closed_at', b.closed_at,
    'votes_total', b.l_votes + b.r_votes, 'votes_needed', s.votes_to_close,
    'my_vote', my_vote, 'can_vote', b.status = 'voting' and mine is null and my_vote is null and not b.hidden,
    'l_votes', case when show_split then b.l_votes end,
    'r_votes', case when show_split then b.r_votes end,
    'winner', b.winner, 'result', b.result, 'l_delta', b.l_delta, 'r_delta', b.r_delta);
  if p_turns then
    j := j || jsonb_build_object('turns', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'n', t.n, 'round', t.n / 2 + 1, 'side', t.side,
               'body', case when t.hidden or t.deleted or b.hidden then null else t.body end,
               'hidden', t.hidden or b.hidden, 'deleted', t.deleted, 'at', t.created_at) order by t.n)
      from debatr.turns t where t.bout_id = b.id), '[]'::jsonb));
  end if;
  return j;
end $$;

create or replace function debatr.seat_json(st debatr.seats) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'nick', st.nick, 'rank', st.rank, 'wins', st.wins, 'losses', st.losses, 'draws', st.draws,
    'forfeits', st.forfeits, 'bouts', st.wins + st.losses + st.draws,
    'win_rate', case when st.wins + st.losses + st.draws >= s.win_rate_min_bouts
                     then round(100.0 * st.wins / nullif(st.wins + st.losses + st.draws, 0)) end,
    'crowd', coalesce((select sum(e.delta) from debatr.events e where e.uid = st.uid and e.kind = 'crowd'), 0),
    'since', st.created_at)
  from debatr.settings s
$$;

-- Today's questions: the same list for every seat, turning over at midnight Eastern.
-- A question you already sat is replaced by the next one in the day's order.
create or replace function debatr.daily(p_topic text, p_uid uuid) returns jsonb language sql stable as $$
  with s as (select * from debatr.settings),
  d as (select (now() at time zone 'America/New_York')::date as day),
  ranked as (
    select c.*, row_number() over (partition by c.topic order by md5(c.id::text || d.day::text)) as rn,
           md5(c.topic || d.day::text) as tkey
      from debatr.claims c, d
     where c.active and (p_topic is null or c.topic = p_topic)
       and (p_uid is null or not exists (
             select 1 from debatr.bouts b where b.claim_id = c.id and (b.l_seat = p_uid or b.r_seat = p_uid)
                and b.status in ('open', 'matched', 'live', 'voting', 'closed')))
  ),
  pick as (
    select x.* from (
      select r.*, case when p_topic is null then r.tkey else lpad(r.rn::text, 6, '0') end as ord
        from ranked r, s
       where (p_topic is not null and r.rn <= s.daily_per_topic) or (p_topic is null and r.rn = 1)) x
     order by x.ord
     limit case when p_topic is null then 8 else 50 end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'claim_id', p.id, 'topic', p.topic, 'topic_name', (select name from debatr.topics t where t.slug = p.topic),
      'claim', p.claim,
      'l', jsonb_build_object('label', p.l_label, 'tier', p.l_tier, 'tier_label', s.weights -> p.l_tier ->> 'label',
                              'win', (s.weights -> p.l_tier ->> 'win')::numeric),
      'r', jsonb_build_object('label', p.r_label, 'tier', debatr.mirror(p.l_tier),
                              'tier_label', s.weights -> debatr.mirror(p.l_tier) ->> 'label',
                              'win', (s.weights -> debatr.mirror(p.l_tier) ->> 'win')::numeric),
      'waiting', (select jsonb_build_object('bout_id', b.id, 'open_side', case when b.l_seat is null then 'l' else 'r' end,
                         'nick', (select nick from debatr.seats where uid = coalesce(b.l_seat, b.r_seat)))
                    from debatr.bouts b where b.claim_id = p.id and b.status = 'open' and not b.hidden
                   order by b.created_at limit 1)
    ) order by p.ord), '[]'::jsonb)
  from pick p, s
$$;

-- Only a salted hash is kept. Run from the SQL editor; the page cannot call this.
create or replace function debatr.set_admin_passphrase(p text) returns text language plpgsql as $$
begin
  if char_length(coalesce(p, '')) < 12 then raise exception 'Use at least 12 characters.'; end if;
  update debatr.admin set pass_hash = extensions.crypt(p, extensions.gen_salt('bf', 10));
  return 'Admin passphrase set.';
end $$;

create or replace function debatr.admin_ok(p text) returns boolean language plpgsql as $$
declare h text;
begin
  select pass_hash into h from debatr.admin;
  if h is null then return false; end if;
  -- bcrypt is slow on purpose; with a 12+ character passphrase, guessing through the page is not practical.
  return h = extensions.crypt(coalesce(p, ''), h);
end $$;

-- ---------------------------------------------------------------------------
-- Public functions: everything the page can do
-- ---------------------------------------------------------------------------

create or replace function public.debatr_state() returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare s debatr.settings; st debatr.seats; v_uid uuid := auth.uid(); me jsonb; mine jsonb := '[]';
begin
  perform debatr.sweep();
  select * into s from debatr.settings;
  if v_uid is not null then
    select * into st from debatr.seats where seats.uid = v_uid;
    if found then
      me := debatr.seat_json(st) || jsonb_build_object('removed', st.removed);
      select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) order by b.created_at desc), '[]') into mine
        from debatr.bouts b where (b.l_seat = v_uid or b.r_seat = v_uid) and b.status in ('open', 'matched', 'live');
    end if;
  end if;
  return jsonb_build_object(
    'now', now(), 'me', me, 'mine', mine,
    'topics', (select jsonb_agg(jsonb_build_object('slug', slug, 'name', name) order by ord) from debatr.topics),
    'to_vote', (select count(*) from debatr.bouts b where b.status = 'voting' and not b.hidden
                  and (v_uid is null or (b.l_seat <> v_uid and b.r_seat <> v_uid
                       and not exists (select 1 from debatr.votes v where v.bout_id = b.id and v.uid = v_uid)))),
    'settings', to_jsonb(s) - 'one',
    'week_start', debatr.week_start());
end $$;

create or replace function public.debatr_sit(p_nick text) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare s debatr.settings; v_uid uuid := auth.uid(); nick text := debatr.clean(p_nick); why text; st debatr.seats; k text;
begin
  if v_uid is null then raise exception 'This browser could not get a seat token. Reload and try again.'; end if;
  select * into s from debatr.settings;
  if exists (select 1 from debatr.seats where seats.uid = v_uid) then raise exception 'You already have a seat.'; end if;
  why := debatr.nick_problem(nick);
  if why is not null then raise exception '%', why; end if;
  k := regexp_replace(lower(nick), '[^a-z0-9]', '', 'g');
  if exists (select 1 from debatr.seats where nick_key = k) then raise exception 'That name is taken.'; end if;
  insert into debatr.seats (uid, nick, nick_key, rank) values (v_uid, nick, k, s.start_rank) returning * into st;
  return debatr.seat_json(st);
end $$;

create or replace function public.debatr_floor(p_topic text default null) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  perform debatr.sweep();
  if p_topic is not null and not exists (select 1 from debatr.topics where slug = p_topic) then
    raise exception 'No such topic.';
  end if;
  return jsonb_build_object(
    'open', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) order by b.created_at desc), '[]')
               from (select * from debatr.bouts where status = 'open' and not hidden
                        and (p_topic is null or topic = p_topic) order by created_at desc limit 40) b),
    'live', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) order by b.started_at desc nulls last), '[]')
               from (select * from debatr.bouts where status in ('matched', 'live') and not hidden
                        and (p_topic is null or topic = p_topic) order by started_at desc nulls last limit 12) b),
    'today', debatr.daily(p_topic, v_uid),
    'day', (now() at time zone 'America/New_York')::date);
end $$;

create or replace function public.debatr_bout(p_id bigint) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare v_uid uuid := auth.uid(); b debatr.bouts;
begin
  perform debatr.sweep();
  select * into b from debatr.bouts where id = p_id;
  if not found or b.status = 'void' then raise exception 'No such bout.'; end if;
  -- Being on the bout page is what "at the podium" means.
  if v_uid is not null and b.status in ('matched', 'live') then
    if v_uid = b.l_seat then update debatr.bouts set l_seen = now() where id = p_id returning * into b;
    elsif v_uid = b.r_seat then update debatr.bouts set r_seen = now() where id = p_id returning * into b; end if;
  end if;
  return debatr.bout_json(b, v_uid, true) || jsonb_build_object('now', now());
end $$;

create or replace function public.debatr_post(p_topic text, p_claim text, p_my_label text, p_other_label text, p_side text, p_tier text)
returns jsonb language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare s debatr.settings; st debatr.seats; b debatr.bouts; why text;
        c text := debatr.clean(p_claim); mine text := debatr.clean(p_my_label); other text := debatr.clean(p_other_label);
begin
  perform debatr.sweep();
  st := debatr.need_seat();
  select * into s from debatr.settings;
  if not exists (select 1 from debatr.topics where slug = p_topic) then raise exception 'Pick a topic.'; end if;
  if p_side not in ('l', 'r') then raise exception 'Pick a podium.'; end if;
  if not (s.weights ? p_tier) then raise exception 'Pick a weight.'; end if;
  if char_length(c) < 12 then raise exception 'Write the claim as a full sentence.'; end if;
  if char_length(c) > s.claim_max_chars then raise exception 'A claim is at most % characters.', s.claim_max_chars; end if;
  if char_length(mine) < 1 or char_length(other) < 1 then raise exception 'Name both sides.'; end if;
  if char_length(mine) > s.label_max_chars or char_length(other) > s.label_max_chars then
    raise exception 'A side name is at most % characters.', s.label_max_chars;
  end if;
  if lower(mine) = lower(other) then raise exception 'The two sides need different names.'; end if;
  why := coalesce(debatr.text_problem(c), debatr.text_problem(mine), debatr.text_problem(other));
  if why is not null then raise exception '%', why; end if;
  if st.last_post_at is not null and st.last_post_at > now() - make_interval(secs => s.post_cooldown_seconds) then
    raise exception 'One post at a time. Try again in a few seconds.';
  end if;
  perform debatr.check_room(st.uid);
  insert into debatr.bouts (topic, claim, l_label, r_label, l_tier, r_tier, created_by, l_seat, r_seat)
  values (p_topic, c,
          case when p_side = 'l' then mine else other end, case when p_side = 'r' then mine else other end,
          case when p_side = 'l' then p_tier else debatr.mirror(p_tier) end,
          case when p_side = 'r' then p_tier else debatr.mirror(p_tier) end,
          st.uid, case when p_side = 'l' then st.uid end, case when p_side = 'r' then st.uid end)
  returning * into b;
  update debatr.seats set last_post_at = now() where uid = st.uid;
  return debatr.bout_json(b, st.uid, true);
end $$;

create or replace function public.debatr_accept(p_id bigint) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare st debatr.seats; b debatr.bouts;
begin
  perform debatr.sweep();
  st := debatr.need_seat();
  select * into b from debatr.bouts where id = p_id for update;
  if not found then raise exception 'No such bout.'; end if;
  if b.status <> 'open' or b.hidden then raise exception 'That podium is no longer open.'; end if;
  if st.uid in (b.l_seat, b.r_seat) then raise exception 'You already hold the other podium.'; end if;
  perform debatr.check_room(st.uid);
  if b.l_seat is null then
    update debatr.bouts set l_seat = st.uid, l_seen = now(), status = 'matched', matched_at = now() where id = p_id returning * into b;
  else
    update debatr.bouts set r_seat = st.uid, r_seen = now(), status = 'matched', matched_at = now() where id = p_id returning * into b;
  end if;
  return debatr.bout_json(b, st.uid, true);
end $$;

-- Take a side of one of today's questions. Joins a waiting seat when one holds the other podium.
create or replace function public.debatr_take(p_claim_id int, p_side text) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare st debatr.seats; c debatr.claims; b debatr.bouts;
begin
  perform debatr.sweep();
  st := debatr.need_seat();
  if p_side not in ('l', 'r') then raise exception 'Pick a podium.'; end if;
  select * into c from debatr.claims where id = p_claim_id and active;
  if not found then raise exception 'No such question.'; end if;
  if exists (select 1 from debatr.bouts where claim_id = c.id and (l_seat = st.uid or r_seat = st.uid)
               and status in ('open', 'matched', 'live')) then
    raise exception 'You already hold a podium on this question.';
  end if;
  select * into b from debatr.bouts
   where claim_id = c.id and status = 'open' and not hidden
     and ((p_side = 'l' and l_seat is null) or (p_side = 'r' and r_seat is null))
   order by created_at limit 1 for update skip locked;
  if found then
    return public.debatr_accept(b.id);
  end if;
  perform debatr.check_room(st.uid);
  insert into debatr.bouts (topic, claim, l_label, r_label, l_tier, r_tier, claim_id, created_by, l_seat, r_seat)
  values (c.topic, c.claim, c.l_label, c.r_label, c.l_tier, debatr.mirror(c.l_tier), c.id, st.uid,
          case when p_side = 'l' then st.uid end, case when p_side = 'r' then st.uid end)
  returning * into b;
  return debatr.bout_json(b, st.uid, true);
end $$;

-- Mystery: a claim and a side you did not choose.
create or replace function public.debatr_mystery() returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare st debatr.seats; b debatr.bouts; c debatr.claims; side text;
begin
  perform debatr.sweep();
  st := debatr.need_seat();
  if exists (select 1 from debatr.bouts where status in ('open', 'matched', 'live')
               and ((l_seat = st.uid and l_mystery) or (r_seat = st.uid and r_mystery))) then
    raise exception 'You already hold a Mystery card. Defend it or walk away from it first.';
  end if;
  perform debatr.check_room(st.uid);
  -- First choice: a seat already waiting on the board.
  select * into b from debatr.bouts
   where status = 'open' and not hidden and coalesce(l_seat, r_seat) <> st.uid
   order by random() limit 1 for update skip locked;
  if found then
    if b.l_seat is null then
      update debatr.bouts set l_seat = st.uid, l_mystery = true, l_seen = now(), status = 'matched', matched_at = now()
       where id = b.id returning * into b;
    else
      update debatr.bouts set r_seat = st.uid, r_mystery = true, r_seen = now(), status = 'matched', matched_at = now()
       where id = b.id returning * into b;
    end if;
    return debatr.bout_json(b, st.uid, true);
  end if;
  -- Otherwise a card from the bank, on a random podium.
  select * into c from debatr.claims cl
   where cl.active and not exists (select 1 from debatr.bouts x where x.claim_id = cl.id and (x.l_seat = st.uid or x.r_seat = st.uid))
   order by random() limit 1;
  if not found then raise exception 'No cards left to draw. Post a take.'; end if;
  side := case when random() < 0.5 then 'l' else 'r' end;
  insert into debatr.bouts (topic, claim, l_label, r_label, l_tier, r_tier, claim_id, created_by, l_seat, r_seat, l_mystery, r_mystery)
  values (c.topic, c.claim, c.l_label, c.r_label, c.l_tier, debatr.mirror(c.l_tier), c.id, st.uid,
          case when side = 'l' then st.uid end, case when side = 'r' then st.uid end, side = 'l', side = 'r')
  returning * into b;
  return debatr.bout_json(b, st.uid, true);
end $$;

-- Leave a bout. Before the first speech it costs nothing, unless the podium came from a
-- Mystery card. Once the match is live, leaving is a forfeit.
create or replace function public.debatr_leave(p_id bigint) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare st debatr.seats; b debatr.bouts; mine text; was_mystery boolean;
begin
  perform debatr.sweep();
  st := debatr.need_seat();
  select * into b from debatr.bouts where id = p_id for update;
  if not found then raise exception 'No such bout.'; end if;
  mine := case when st.uid = b.l_seat then 'l' when st.uid = b.r_seat then 'r' end;
  if mine is null then raise exception 'You are not on this bout.'; end if;
  was_mystery := case when mine = 'l' then b.l_mystery else b.r_mystery end;
  if b.status = 'open' then
    update debatr.bouts set status = 'withdrawn', closed_at = now() where id = p_id returning * into b;
  elsif b.status = 'matched' then
    if mine = 'l' then
      update debatr.bouts set l_seat = null, l_mystery = false, l_seen = null, status = 'open', matched_at = null where id = p_id returning * into b;
    else
      update debatr.bouts set r_seat = null, r_mystery = false, r_seen = null, status = 'open', matched_at = null where id = p_id returning * into b;
    end if;
  elsif b.status = 'live' then
    perform debatr.settle(p_id, case when mine = 'l' then 'r' else 'l' end, 'forfeit');
    select * into b from debatr.bouts where id = p_id;
    return debatr.bout_json(b, st.uid, true);
  else
    raise exception 'This bout is already with the room.';
  end if;
  if was_mystery then perform debatr.walk_penalty(st.uid, p_id); end if;
  return debatr.bout_json(b, st.uid, true);
end $$;

-- The clock starts only when both podiums are on the bout page.
create or replace function public.debatr_start(p_id bigint) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare s debatr.settings; st debatr.seats; b debatr.bouts; other_seen timestamptz;
begin
  perform debatr.sweep();
  st := debatr.need_seat();
  select * into s from debatr.settings;
  select * into b from debatr.bouts where id = p_id for update;
  if not found then raise exception 'No such bout.'; end if;
  if st.uid not in (b.l_seat, b.r_seat) then raise exception 'You are not on this bout.'; end if;
  if b.status = 'live' then return debatr.bout_json(b, st.uid, true); end if;
  if b.status <> 'matched' then raise exception 'This bout cannot start.'; end if;
  other_seen := case when st.uid = b.l_seat then b.r_seen else b.l_seen end;
  if other_seen is null or other_seen < now() - make_interval(secs => s.presence_seconds) then
    raise exception 'The other podium is not here yet. The clock starts when you are both on this page.';
  end if;
  update debatr.bouts set status = 'live', started_at = now(), rounds = s.rounds, turn_seconds = s.turn_seconds,
         turn_no = 0, turn_deadline = now() + make_interval(secs => s.turn_seconds),
         l_seen = case when st.uid = l_seat then now() else l_seen end,
         r_seen = case when st.uid = r_seat then now() else r_seen end
   where id = p_id returning * into b;
  return debatr.bout_json(b, st.uid, true) || jsonb_build_object('now', now());
end $$;

create or replace function public.debatr_say(p_id bigint, p_body text) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare s debatr.settings; st debatr.seats; b debatr.bouts; side text; body text := btrim(coalesce(p_body, '')); why text;
begin
  perform debatr.sweep();
  st := debatr.need_seat();
  select * into s from debatr.settings;
  select * into b from debatr.bouts where id = p_id for update;
  if not found then raise exception 'No such bout.'; end if;
  if b.status <> 'live' then raise exception 'The clock ran out on this match.'; end if;
  side := case when b.turn_no % 2 = 0 then 'l' else 'r' end;
  if (side = 'l' and st.uid <> b.l_seat) or (side = 'r' and st.uid <> b.r_seat) then raise exception 'Not your turn.'; end if;
  if char_length(body) < 1 then raise exception 'Say something.'; end if;
  if char_length(body) > s.turn_max_chars then raise exception 'A turn is at most % characters.', s.turn_max_chars; end if;
  why := debatr.text_problem(body);
  if why is not null then raise exception '%', why; end if;
  insert into debatr.turns (bout_id, n, side, body) values (p_id, b.turn_no, side, body);
  if b.turn_no + 1 >= b.rounds * 2 then
    update debatr.bouts set turn_no = turn_no + 1, status = 'voting', ended_at = now(), turn_deadline = null,
           vote_deadline = now() + make_interval(hours => s.vote_window_hours)
     where id = p_id returning * into b;
  else
    update debatr.bouts set turn_no = turn_no + 1, turn_deadline = now() + make_interval(secs => b.turn_seconds)
     where id = p_id returning * into b;
  end if;
  return debatr.bout_json(b, st.uid, true) || jsonb_build_object('now', now());
end $$;

-- One vote per device per bout. The two debaters cannot vote on their own bout.
create or replace function public.debatr_vote(p_id bigint, p_side text) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare s debatr.settings; v_uid uuid := auth.uid(); b debatr.bouts;
begin
  perform debatr.sweep();
  if v_uid is null then raise exception 'This browser could not get a voting token. Reload and try again.'; end if;
  if exists (select 1 from debatr.seats where seats.uid = v_uid and removed) then raise exception 'This seat was removed.'; end if;
  if p_side not in ('l', 'r') then raise exception 'Pick a side.'; end if;
  select * into s from debatr.settings;
  select * into b from debatr.bouts where id = p_id for update;
  if not found then raise exception 'No such bout.'; end if;
  if b.status <> 'voting' or b.hidden then raise exception 'Voting is closed on this bout.'; end if;
  if v_uid in (b.l_seat, b.r_seat) then raise exception 'You cannot vote on your own bout.'; end if;
  if exists (select 1 from debatr.votes v where v.bout_id = p_id and v.uid = v_uid) then
    raise exception 'You already voted on this bout.';
  end if;
  insert into debatr.votes (bout_id, uid, side) values (p_id, v_uid, p_side);
  update debatr.bouts set l_votes = l_votes + (case when p_side = 'l' then 1 else 0 end),
                          r_votes = r_votes + (case when p_side = 'r' then 1 else 0 end)
   where id = p_id returning * into b;
  if b.l_votes + b.r_votes >= s.votes_to_close then
    perform debatr.settle(p_id, case when b.l_votes > b.r_votes then 'l' when b.r_votes > b.l_votes then 'r' else null end, 'votes');
    select * into b from debatr.bouts where id = p_id;
  end if;
  return debatr.bout_json(b, v_uid, true);
end $$;

create or replace function public.debatr_vote_queue() returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  perform debatr.sweep();
  return jsonb_build_object(
    'bouts', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, true) order by (b.l_votes + b.r_votes) desc, b.ended_at), '[]')
                from (select * from debatr.bouts x where x.status = 'voting' and not x.hidden
                         and (v_uid is null or (x.l_seat <> v_uid and x.r_seat <> v_uid
                              and not exists (select 1 from debatr.votes v where v.bout_id = x.id and v.uid = v_uid)))
                       order by (x.l_votes + x.r_votes) desc, x.ended_at limit 12) b),
    'voted', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) order by b.ended_at desc), '[]')
                from (select x.* from debatr.bouts x join debatr.votes v on v.bout_id = x.id and v.uid = v_uid
                       where x.status = 'voting' order by x.ended_at desc limit 12) b));
end $$;

create or replace function public.debatr_cards() returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  perform debatr.sweep();
  return jsonb_build_object(
    'mine', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) order by coalesce(b.closed_at, b.ended_at) desc), '[]')
               from (select * from debatr.bouts where v_uid is not null and (l_seat = v_uid or r_seat = v_uid)
                        and status in ('voting', 'closed') order by coalesce(closed_at, ended_at) desc limit 40) b),
    'latest', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) order by b.closed_at desc), '[]')
                 from (select * from debatr.bouts where status = 'closed' and not hidden order by closed_at desc limit 30) b));
end $$;

create or replace function public.debatr_rank() returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare v_uid uuid := auth.uid(); ws timestamptz := debatr.week_start();
begin
  perform debatr.sweep();
  return jsonb_build_object(
    'week_start', ws,
    'debaters_all', (select coalesce(jsonb_agg(debatr.seat_json(st) order by st.rank desc, st.created_at), '[]')
                       from (select * from debatr.seats where not removed and wins + losses + draws > 0
                              order by rank desc, created_at limit 50) st),
    'debaters_week', (select coalesce(jsonb_agg(jsonb_build_object('nick', w.nick, 'rank', w.rank, 'net', w.net,
                                'wins', w.wins, 'losses', w.losses) order by w.net desc, w.rank desc), '[]')
                        from (select st.nick, st.rank, sum(e.delta) as net,
                                     count(*) filter (where e.kind = 'win') as wins,
                                     count(*) filter (where e.kind = 'loss') as losses
                                from debatr.events e join debatr.seats st on st.uid = e.uid and not st.removed
                               where e.kind in ('win', 'loss', 'walk') and e.created_at >= ws
                               group by st.uid, st.nick, st.rank order by sum(e.delta) desc, st.rank desc limit 50) w),
    'crowd_all', (select coalesce(jsonb_agg(jsonb_build_object('nick', c.nick, 'points', c.pts) order by c.pts desc, c.nick), '[]')
                    from (select st.nick, sum(e.delta) as pts from debatr.events e
                            join debatr.seats st on st.uid = e.uid and not st.removed
                           where e.kind = 'crowd' group by st.uid, st.nick order by sum(e.delta) desc, st.nick limit 50) c),
    'crowd_week', (select coalesce(jsonb_agg(jsonb_build_object('nick', c.nick, 'points', c.pts) order by c.pts desc, c.nick), '[]')
                     from (select st.nick, sum(e.delta) as pts from debatr.events e
                             join debatr.seats st on st.uid = e.uid and not st.removed
                            where e.kind = 'crowd' and e.created_at >= ws
                            group by st.uid, st.nick order by sum(e.delta) desc, st.nick limit 50) c),
    'hot', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) || jsonb_build_object('week_votes', h.n) order by h.n desc, b.id), '[]')
              from (select v.bout_id, count(*) as n from debatr.votes v where v.created_at >= ws
                     group by v.bout_id order by count(*) desc limit 10) h
              join debatr.bouts b on b.id = h.bout_id and not b.hidden and b.status in ('voting', 'closed')));
end $$;

create or replace function public.debatr_seat(p_nick text) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare v_uid uuid := auth.uid(); st debatr.seats;
begin
  perform debatr.sweep();
  select * into st from debatr.seats where nick_key = regexp_replace(lower(coalesce(p_nick, '')), '[^a-z0-9]', '', 'g');
  if not found or st.removed then raise exception 'No such seat.'; end if;
  return jsonb_build_object(
    'seat', debatr.seat_json(st),
    'is_me', v_uid is not null and v_uid = st.uid,
    'cards', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) order by coalesce(b.closed_at, b.ended_at) desc), '[]')
                from (select * from debatr.bouts where (l_seat = st.uid or r_seat = st.uid) and not hidden
                         and status in ('voting', 'closed') order by coalesce(closed_at, ended_at) desc limit 40) b),
    'up', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) order by b.created_at desc), '[]')
             from debatr.bouts b where (b.l_seat = st.uid or b.r_seat = st.uid) and not b.hidden
              and b.status in ('open', 'matched', 'live')));
end $$;

-- Three reports from different devices hide a speech or a claim until the admin reviews it.
create or replace function public.debatr_report(p_type text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare s debatr.settings; v_uid uuid := auth.uid(); n int;
begin
  if v_uid is null then raise exception 'This browser could not get a token. Reload and try again.'; end if;
  if p_type not in ('turn', 'bout') then raise exception 'Nothing to report.'; end if;
  select * into s from debatr.settings;
  if p_type = 'turn' and not exists (select 1 from debatr.turns where id = p_id) then raise exception 'Nothing to report.'; end if;
  if p_type = 'bout' and not exists (select 1 from debatr.bouts where id = p_id) then raise exception 'Nothing to report.'; end if;
  insert into debatr.reports (target_type, target_id, uid) values (p_type, p_id, v_uid) on conflict do nothing;
  select count(*) into n from debatr.reports where target_type = p_type and target_id = p_id;
  if n >= s.reports_to_hide then
    if p_type = 'turn' then update debatr.turns set hidden = true where id = p_id and not cleared and not deleted;
    else update debatr.bouts set hidden = true where id = p_id and not cleared; end if;
  end if;
  return jsonb_build_object('reported', true);
end $$;

-- Admin: the passphrase travels with each call and is checked against the stored hash.
create or replace function public.debatr_admin_queue(p_pass text) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
begin
  if not debatr.admin_ok(p_pass) then return jsonb_build_object('error', 'Wrong passphrase.'); end if;
  return jsonb_build_object(
    'turns', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'bout_id', t.bout_id, 'body', t.body, 'side', t.side,
                       'claim', b.claim, 'nick', (select nick from debatr.seats where uid = case when t.side = 'l' then b.l_seat else b.r_seat end),
                       'reports', (select count(*) from debatr.reports r where r.target_type = 'turn' and r.target_id = t.id)) order by t.created_at desc), '[]')
                from debatr.turns t join debatr.bouts b on b.id = t.bout_id where t.hidden and not t.deleted),
    'bouts', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'claim', b.claim, 'status', b.status,
                       'nick', (select nick from debatr.seats where uid = b.created_by),
                       'reports', (select count(*) from debatr.reports r where r.target_type = 'bout' and r.target_id = b.id)) order by b.created_at desc), '[]')
                from debatr.bouts b where b.hidden and b.status <> 'void'),
    'seats', (select count(*) from debatr.seats where not removed),
    'bouts_total', (select count(*) from debatr.bouts));
end $$;

-- p_action: restore_turn, delete_turn, restore_bout, void_bout, remove_seat (p_nick).
create or replace function public.debatr_admin_do(p_pass text, p_action text, p_id bigint default null, p_nick text default null) returns jsonb
language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare b debatr.bouts; st debatr.seats; x record;
begin
  if not debatr.admin_ok(p_pass) then return jsonb_build_object('error', 'Wrong passphrase.'); end if;
  if p_action = 'restore_turn' then
    update debatr.turns set hidden = false, cleared = true where id = p_id;
  elsif p_action = 'delete_turn' then
    update debatr.turns set deleted = true, hidden = false, body = '' where id = p_id;
  elsif p_action = 'restore_bout' then
    update debatr.bouts set hidden = false, cleared = true where id = p_id;
  elsif p_action = 'void_bout' then
    select * into b from debatr.bouts where id = p_id for update;
    if not found then return jsonb_build_object('error', 'No such bout.'); end if;
    if b.status = 'closed' then
      -- Take the result back out of the book.
      update debatr.seats set rank = greatest(rank - b.l_delta, 0) where uid = b.l_seat;
      update debatr.seats set rank = greatest(rank - b.r_delta, 0) where uid = b.r_seat;
      if b.winner is null then
        update debatr.seats set draws = greatest(draws - 1, 0) where uid in (b.l_seat, b.r_seat);
      else
        update debatr.seats set wins = greatest(wins - 1, 0) where uid = case when b.winner = 'l' then b.l_seat else b.r_seat end;
        update debatr.seats set losses = greatest(losses - 1, 0),
               forfeits = greatest(forfeits - (case when b.result = 'forfeit' then 1 else 0 end), 0)
         where uid = case when b.winner = 'l' then b.r_seat else b.l_seat end;
      end if;
      delete from debatr.events where bout_id = p_id and kind in ('win', 'loss', 'crowd');
    end if;
    update debatr.bouts set status = 'void', closed_at = now(), turn_deadline = null where id = p_id;
  elsif p_action = 'remove_seat' then
    select * into st from debatr.seats where nick_key = regexp_replace(lower(coalesce(p_nick, '')), '[^a-z0-9]', '', 'g');
    if not found then return jsonb_build_object('error', 'No such seat.'); end if;
    update debatr.seats set removed = true where uid = st.uid;
    update debatr.bouts set status = 'void', closed_at = now() where status in ('open', 'matched') and (l_seat = st.uid or r_seat = st.uid);
    for x in select id, l_seat from debatr.bouts where status = 'live' and (l_seat = st.uid or r_seat = st.uid) loop
      perform debatr.settle(x.id, case when x.l_seat = st.uid then 'r' else 'l' end, 'forfeit');
    end loop;
  else
    return jsonb_build_object('error', 'Unknown action.');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema debatr from public;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'debatr\_%' loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;
