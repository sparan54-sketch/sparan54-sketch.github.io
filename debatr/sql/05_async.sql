-- DEBATR: turn-based bouts. The poster writes the opening speech; a bout is listed once it has one.
-- Whoever answers has 24 hours a turn. Nobody has to be online together. Safe to re-run.

alter table debatr.bouts add column if not exists first_side text not null default 'l';
alter table debatr.settings alter column turn_seconds set default 86400;
update debatr.settings set turn_seconds = 86400 where turn_seconds = 300;

create or replace function debatr.turn_side(b debatr.bouts) returns text language sql immutable as $$
  select case when b.turn_no % 2 = 0 then b.first_side when b.first_side = 'l' then 'r' else 'l' end
$$;

create or replace function debatr.sweep() returns void language plpgsql as $$
declare s debatr.settings; b debatr.bouts;
begin
  select * into s from debatr.settings;
  for b in select * from debatr.bouts where status = 'live' and turn_deadline < now() loop
    perform debatr.settle(b.id, case when debatr.turn_side(b) = 'l' then 'r' else 'l' end, 'forfeit');
  end loop;
  for b in select * from debatr.bouts where status = 'voting' and vote_deadline < now() loop
    perform debatr.settle(b.id, case when b.l_votes > b.r_votes then 'l' when b.r_votes > b.l_votes then 'r' else null end, 'timeout');
  end loop;
  update debatr.bouts set status = 'expired', closed_at = now()
   where status = 'open' and created_at < now() - make_interval(days => s.open_bout_days);
end $$;

create or replace function debatr.bout_json(b debatr.bouts, p_uid uuid, p_turns boolean) returns jsonb
language plpgsql stable as $$
declare s debatr.settings; mine text; my_vote text; j jsonb; show_split boolean;
begin
  select * into s from debatr.settings;
  mine := case when p_uid is null then null when p_uid = b.l_seat then 'l' when p_uid = b.r_seat then 'r' end;
  if p_uid is not null then select v.side into my_vote from debatr.votes v where v.bout_id = b.id and v.uid = p_uid; end if;
  show_split := b.status = 'closed' or my_vote is not null;
  j := jsonb_build_object(
    'id', b.id, 'topic', b.topic, 'topic_name', (select name from debatr.topics where slug = b.topic),
    'claim', case when b.hidden then null else b.claim end, 'hidden', b.hidden, 'status', b.status,
    'l', debatr.side_json(b.l_label, b.l_tier, b.l_seat, b.l_mystery, b.l_seen),
    'r', debatr.side_json(b.r_label, b.r_tier, b.r_seat, b.r_mystery, b.r_seen),
    'mine', mine, 'house', b.claim_id is not null, 'first', b.first_side,
    'opening', case when b.hidden then null else
                 (select t.body from debatr.turns t where t.bout_id = b.id and t.n = 0 and not t.hidden and not t.deleted) end,
    'rounds', coalesce(b.rounds, s.rounds), 'turn_seconds', coalesce(b.turn_seconds, s.turn_seconds),
    'turn_no', b.turn_no,
    'turn_side', case when b.status = 'live' or (b.status = 'open' and b.turn_no = 0) then debatr.turn_side(b) end,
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

-- A question counts as "waiting" only once its opener has spoken.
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
                    from debatr.bouts b where b.claim_id = p.id and b.status = 'open' and b.turn_no >= 1 and not b.hidden
                   order by b.created_at limit 1)
    ) order by p.ord), '[]'::jsonb)
  from pick p, s
$$;

-- Seat the challenger and start the 24-hour clock on their reply.
create or replace function debatr.go_live(p_id bigint, p_uid uuid, p_mystery boolean) returns debatr.bouts language plpgsql as $$
declare s debatr.settings; b debatr.bouts;
begin
  select * into s from debatr.settings;
  update debatr.bouts set
         l_seat = coalesce(l_seat, p_uid), r_seat = case when l_seat is null then r_seat else p_uid end,
         l_mystery = l_mystery or (l_seat is null and p_mystery), r_mystery = r_mystery or (l_seat is not null and p_mystery),
         status = 'live', matched_at = now(), started_at = now(), rounds = s.rounds, turn_seconds = s.turn_seconds,
         turn_deadline = now() + make_interval(secs => s.turn_seconds)
   where id = p_id returning * into b;
  return b;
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
               from (select * from debatr.bouts where status = 'open' and turn_no >= 1 and not hidden
                        and (p_topic is null or topic = p_topic) order by created_at desc limit 40) b),
    'live', (select coalesce(jsonb_agg(debatr.bout_json(b, v_uid, false) order by b.started_at desc nulls last), '[]')
               from (select * from debatr.bouts where status = 'live' and not hidden
                        and (p_topic is null or topic = p_topic) order by started_at desc nulls last limit 12) b),
    'today', debatr.daily(p_topic, v_uid),
    'day', (now() at time zone 'America/New_York')::date);
end $$;

drop function if exists public.debatr_post(text, text, text, text, text, text);
create or replace function public.debatr_post(p_topic text, p_claim text, p_my_label text, p_other_label text, p_side text, p_tier text, p_opening text)
returns jsonb language plpgsql security definer set search_path = debatr, public, extensions, pg_temp as $$
declare s debatr.settings; st debatr.seats; b debatr.bouts; why text;
        c text := debatr.clean(p_claim); mine text := debatr.clean(p_my_label); other text := debatr.clean(p_other_label);
        body text := btrim(coalesce(p_opening, ''));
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
  if char_length(body) < 20 then raise exception 'Write your opening speech. It is what a challenger answers.'; end if;
  if char_length(body) > s.turn_max_chars then raise exception 'A turn is at most % characters.', s.turn_max_chars; end if;
  why := coalesce(debatr.text_problem(c), debatr.text_problem(mine), debatr.text_problem(other), debatr.text_problem(body));
  if why is not null then raise exception '%', why; end if;
  if st.last_post_at is not null and st.last_post_at > now() - make_interval(secs => s.post_cooldown_seconds) then
    raise exception 'One post at a time. Try again in a few seconds.';
  end if;
  perform debatr.check_room(st.uid);
  insert into debatr.bouts (topic, claim, l_label, r_label, l_tier, r_tier, created_by, l_seat, r_seat, first_side, turn_no)
  values (p_topic, c,
          case when p_side = 'l' then mine else other end, case when p_side = 'r' then mine else other end,
          case when p_side = 'l' then p_tier else debatr.mirror(p_tier) end,
          case when p_side = 'r' then p_tier else debatr.mirror(p_tier) end,
          st.uid, case when p_side = 'l' then st.uid end, case when p_side = 'r' then st.uid end, p_side, 1)
  returning * into b;
  insert into debatr.turns (bout_id, n, side, body) values (b.id, 0, p_side, body);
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
  if b.turn_no < 1 then raise exception 'The opener has not spoken yet.'; end if;
  perform debatr.check_room(st.uid);
  b := debatr.go_live(p_id, st.uid, false);
  return debatr.bout_json(b, st.uid, true) || jsonb_build_object('now', now());
end $$;

-- Take a side of one of today's questions. Joins a waiting opener on the other podium,
-- or starts a new bout that is listed once you write the opening.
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
   where claim_id = c.id and status = 'open' and turn_no >= 1 and not hidden
     and ((p_side = 'l' and l_seat is null) or (p_side = 'r' and r_seat is null))
   order by created_at limit 1 for update skip locked;
  if found then
    return public.debatr_accept(b.id);
  end if;
  perform debatr.check_room(st.uid);
  insert into debatr.bouts (topic, claim, l_label, r_label, l_tier, r_tier, claim_id, created_by, l_seat, r_seat, first_side)
  values (c.topic, c.claim, c.l_label, c.r_label, c.l_tier, debatr.mirror(c.l_tier), c.id, st.uid,
          case when p_side = 'l' then st.uid end, case when p_side = 'r' then st.uid end, p_side)
  returning * into b;
  return debatr.bout_json(b, st.uid, true);
end $$;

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
  select * into b from debatr.bouts
   where status = 'open' and turn_no >= 1 and not hidden and coalesce(l_seat, r_seat) <> st.uid
   order by random() limit 1 for update skip locked;
  if found then
    b := debatr.go_live(b.id, st.uid, true);
    return debatr.bout_json(b, st.uid, true);
  end if;
  select * into c from debatr.claims cl
   where cl.active and not exists (select 1 from debatr.bouts x where x.claim_id = cl.id and (x.l_seat = st.uid or x.r_seat = st.uid))
   order by random() limit 1;
  if not found then raise exception 'No cards left to draw. Post a take.'; end if;
  side := case when random() < 0.5 then 'l' else 'r' end;
  insert into debatr.bouts (topic, claim, l_label, r_label, l_tier, r_tier, claim_id, created_by, l_seat, r_seat, l_mystery, r_mystery, first_side)
  values (c.topic, c.claim, c.l_label, c.r_label, c.l_tier, debatr.mirror(c.l_tier), c.id, st.uid,
          case when side = 'l' then st.uid end, case when side = 'r' then st.uid end, side = 'l', side = 'r', side)
  returning * into b;
  return debatr.bout_json(b, st.uid, true);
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
  if b.status = 'open' and b.turn_no >= 1 then raise exception 'Your opening is in. Waiting for a challenger.'; end if;
  if b.status not in ('open', 'live') then raise exception 'The clock ran out on this match.'; end if;
  side := debatr.turn_side(b);
  if (side = 'l' and st.uid is distinct from b.l_seat) or (side = 'r' and st.uid is distinct from b.r_seat) then raise exception 'Not your turn.'; end if;
  if char_length(body) < 1 then raise exception 'Say something.'; end if;
  if b.turn_no = 0 and char_length(body) < 20 then raise exception 'Write a real opening. It is what a challenger answers.'; end if;
  if char_length(body) > s.turn_max_chars then raise exception 'A turn is at most % characters.', s.turn_max_chars; end if;
  why := debatr.text_problem(body);
  if why is not null then raise exception '%', why; end if;
  insert into debatr.turns (bout_id, n, side, body) values (p_id, b.turn_no, side, body);
  if b.status = 'open' then
    update debatr.bouts set turn_no = 1 where id = p_id returning * into b;
  elsif b.turn_no + 1 >= b.rounds * 2 then
    update debatr.bouts set turn_no = turn_no + 1, status = 'voting', ended_at = now(), turn_deadline = null,
           vote_deadline = now() + make_interval(hours => s.vote_window_hours)
     where id = p_id returning * into b;
  else
    update debatr.bouts set turn_no = turn_no + 1, turn_deadline = now() + make_interval(secs => b.turn_seconds)
     where id = p_id returning * into b;
  end if;
  return debatr.bout_json(b, st.uid, true) || jsonb_build_object('now', now());
end $$;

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
