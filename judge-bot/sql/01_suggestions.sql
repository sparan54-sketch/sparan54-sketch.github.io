-- Judge Bot case suggestions: people suggest a case, everyone upvotes, the owner picks.
-- Lives in the same Supabase project as DEBATR and reuses its word filter (debatr.text_problem).
-- Safe to re-run: it never drops data.

create schema if not exists judgebot;

-- Tables live in a private schema the public API does not expose.
-- The page can only call the public judgebot_* functions below.
create table if not exists judgebot.suggestions (
  id         bigint generated always as identity primary key,
  defendant  text        not null check (char_length(defendant) between 3 and 60),
  pitch      text        not null check (char_length(pitch) between 20 and 600),
  author     uuid        not null,               -- the browser that sent it, not a person
  hidden     boolean     not null default false, -- set true to take one off the board
  picked     boolean     not null default false, -- set true once it is in Judge Bot
  created_at timestamptz not null default now()
);

create table if not exists judgebot.votes (
  suggestion_id bigint      not null references judgebot.suggestions (id) on delete cascade,
  voter         uuid        not null,
  created_at    timestamptz not null default now(),
  primary key (suggestion_id, voter)
);

alter table judgebot.suggestions enable row level security;
alter table judgebot.votes enable row level security;
revoke all on schema judgebot from anon, authenticated;

-- The board: every visible suggestion with its vote count, most votes first.
create or replace function public.judgebot_list(p_voter uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(row_to_json(t) order by t.picked desc, t.votes desc, t.created_at desc), '[]'::jsonb)
  from (
    select s.id, s.defendant, s.pitch, s.picked, s.created_at,
           (select count(*) from judgebot.votes v where v.suggestion_id = s.id)::int as votes,
           exists (select 1 from judgebot.votes v where v.suggestion_id = s.id and v.voter = p_voter) as mine
    from judgebot.suggestions s
    where not s.hidden
    order by s.created_at desc
    limit 300
  ) t
$$;

-- Suggest a case. Three a day per browser, no links, no slurs or threats.
create or replace function public.judgebot_suggest(p_defendant text, p_pitch text, p_voter uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d text; p text; n int; new_id bigint; problem text;
begin
  if p_voter is null then raise exception 'Reload the page and try again.'; end if;
  d := btrim(regexp_replace(coalesce(p_defendant, ''), '\s+', ' ', 'g'));
  p := btrim(regexp_replace(coalesce(p_pitch, ''), '\s+', ' ', 'g'));
  if char_length(d) < 3 or char_length(d) > 60 then
    raise exception 'The defendant''s name is 3 to 60 characters.';
  end if;
  if char_length(p) < 20 or char_length(p) > 600 then
    raise exception 'Tell us what happened in 20 to 600 characters.';
  end if;
  problem := coalesce(debatr.text_problem(d), debatr.text_problem(p));
  if problem is not null then raise exception '%', problem; end if;
  select count(*) into n from judgebot.suggestions
   where author = p_voter and created_at > now() - interval '1 day';
  if n >= 3 then raise exception 'That''s three cases today. Come back tomorrow.'; end if;
  if exists (select 1 from judgebot.suggestions where lower(defendant) = lower(d) and lower(pitch) = lower(p)) then
    raise exception 'That case is already on the board.';
  end if;
  insert into judgebot.suggestions (defendant, pitch, author) values (d, p, p_voter) returning id into new_id;
  insert into judgebot.votes (suggestion_id, voter) values (new_id, p_voter);
  return jsonb_build_object('id', new_id);
end $$;

-- Upvote, or take your upvote back. Returns the new count.
create or replace function public.judgebot_vote(p_id bigint, p_voter uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n int; on_it boolean;
begin
  if p_voter is null then raise exception 'Reload the page and try again.'; end if;
  if not exists (select 1 from judgebot.suggestions where id = p_id and not hidden) then
    raise exception 'That case is gone.';
  end if;
  delete from judgebot.votes where suggestion_id = p_id and voter = p_voter;
  if found then on_it := false;
  else
    insert into judgebot.votes (suggestion_id, voter) values (p_id, p_voter);
    on_it := true;
  end if;
  select count(*) into n from judgebot.votes where suggestion_id = p_id;
  return jsonb_build_object('votes', n, 'mine', on_it);
end $$;

-- Who may call what
revoke execute on function public.judgebot_list(uuid) from public;
revoke execute on function public.judgebot_suggest(text, text, uuid) from public;
revoke execute on function public.judgebot_vote(bigint, uuid) from public;
grant execute on function public.judgebot_list(uuid) to anon, authenticated;
grant execute on function public.judgebot_suggest(text, text, uuid) to anon, authenticated;
grant execute on function public.judgebot_vote(bigint, uuid) to anon, authenticated;
