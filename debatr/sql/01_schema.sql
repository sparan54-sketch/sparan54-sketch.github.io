-- DEBATR database: tables, settings and house rules.
-- Run in the Supabase SQL editor (or through the Supabase connector). Safe to re-run: it never drops data.
-- Order: 01_schema.sql, 02_functions.sql, 03_blocked.sql, 04_claims.sql

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Every table lives in a private schema that the public API does not expose.
-- The page can only call the functions in 02_functions.sql.
create schema if not exists debatr;

-- ---------------------------------------------------------------------------
-- THE ONE SETTINGS BLOCK. Change a number here (update debatr.settings set ...)
-- and the game and the Rules page follow.
-- ---------------------------------------------------------------------------
create table if not exists debatr.settings (
  one boolean primary key default true check (one),
  votes_to_close        int     not null default 15,   -- a bout closes at this many votes (keep it odd)
  vote_window_hours     int     not null default 72,   -- or after this long, with whoever leads
  rounds                int     not null default 3,
  turn_seconds          int     not null default 300,  -- 5 minutes a turn
  turn_max_chars        int     not null default 500,
  claim_max_chars       int     not null default 140,
  label_max_chars       int     not null default 24,
  start_rank            int     not null default 1000,
  rank_k                numeric not null default 4,    -- rank change = vote margin x rank_k x weight
  weights               jsonb   not null default '{
    "favorite":      {"label": "Favorite",      "win": 0.6,  "loss": 1.4},
    "lean_favorite": {"label": "Lean favorite", "win": 0.85, "loss": 1.15},
    "tossup":        {"label": "Toss-up",       "win": 1,    "loss": 1},
    "lean_dog":      {"label": "Lean dog",      "win": 1.25, "loss": 0.8},
    "dog":           {"label": "Dog",           "win": 1.6,  "loss": 0.6}
  }',
  mystery_walk_penalty  int     not null default 18,
  crowd_points          int     not null default 1,    -- per vote for the side that won
  win_rate_min_bouts    int     not null default 5,
  reports_to_hide       int     not null default 3,
  open_bout_days        int     not null default 7,    -- an unaccepted bout leaves the board after this
  unstarted_hours       int     not null default 48,   -- an accepted bout that never starts is cleared
  max_open_bouts        int     not null default 3,    -- per seat, not counting bouts in the vote
  presence_seconds      int     not null default 30,   -- both podiums must be on the bout page to start
  daily_per_topic       int     not null default 4,    -- today's questions per topic
  nick_min              int     not null default 3,
  nick_max              int     not null default 16,
  post_cooldown_seconds int     not null default 20
);
insert into debatr.settings default values on conflict do nothing;

create table if not exists debatr.topics (
  slug text primary key,
  name text not null,
  ord  int  not null
);
insert into debatr.topics (slug, name, ord) values
  ('sports','Sports',1),('politics','Politics',2),('society','Society',3),('ideas','Ideas',4),
  ('history','History',5),('film','Film',6),('shows','Shows',7),('books','Books',8),
  ('ethics','Ethics',9),('method','Method',10),('health','Health',11),('conspiracy','Conspiracy',12),
  ('education','Education',13),('law','Law',14),('technology','Technology',15),('art','Art',16),
  ('food','Food',17),('family','Family',18),('climate','Climate',19),('prediction','Prediction',20)
on conflict (slug) do nothing;

create table if not exists debatr.seats (
  uid         uuid primary key,
  nick        text not null,
  nick_key    text not null unique,
  rank        int  not null,
  wins        int  not null default 0,
  losses      int  not null default 0,
  draws       int  not null default 0,
  forfeits    int  not null default 0,
  removed     boolean not null default false,
  last_post_at timestamptz,
  created_at  timestamptz not null default now()
);

-- The question bank behind today's questions and Mystery cards.
create table if not exists debatr.claims (
  id      int generated always as identity primary key,
  topic   text not null references debatr.topics(slug),
  claim   text not null unique,
  l_label text not null,
  r_label text not null,
  l_tier  text not null,
  active  boolean not null default true
);

create table if not exists debatr.bouts (
  id            bigint generated always as identity primary key,
  topic         text not null references debatr.topics(slug),
  claim         text not null,
  l_label       text not null,
  r_label       text not null,
  l_tier        text not null,          -- locked at post, never repriced
  r_tier        text not null,
  claim_id      int references debatr.claims(id),
  created_by    uuid not null,
  l_seat        uuid references debatr.seats(uid),
  r_seat        uuid references debatr.seats(uid),
  l_mystery     boolean not null default false,
  r_mystery     boolean not null default false,
  status        text not null default 'open',  -- open, matched, live, voting, closed, withdrawn, expired, void
  rounds        int,
  turn_seconds  int,
  turn_no       int not null default 0,        -- next turn, 0-based; even = left, odd = right
  turn_deadline timestamptz,
  l_seen        timestamptz,
  r_seen        timestamptz,
  l_votes       int not null default 0,
  r_votes       int not null default 0,
  winner        text,                          -- 'l', 'r' or null for a draw
  result        text,                          -- 'votes', 'timeout', 'draw', 'forfeit'
  l_delta       int not null default 0,
  r_delta       int not null default 0,
  hidden        boolean not null default false,
  cleared       boolean not null default false, -- an admin restored it; reports no longer hide it
  created_at    timestamptz not null default now(),
  matched_at    timestamptz,
  started_at    timestamptz,
  ended_at      timestamptz,                   -- last speech in; voting opens
  vote_deadline timestamptz,
  closed_at     timestamptz
);
create index if not exists bouts_status_idx on debatr.bouts (status);
create index if not exists bouts_l_idx on debatr.bouts (l_seat);
create index if not exists bouts_r_idx on debatr.bouts (r_seat);
create index if not exists bouts_claim_idx on debatr.bouts (claim_id);

create table if not exists debatr.turns (
  id         bigint generated always as identity primary key,
  bout_id    bigint not null references debatr.bouts(id) on delete cascade,
  n          int not null,
  side       text not null,
  body       text not null,
  hidden     boolean not null default false,
  cleared    boolean not null default false,
  deleted    boolean not null default false,
  created_at timestamptz not null default now(),
  unique (bout_id, n)
);

create table if not exists debatr.votes (
  bout_id    bigint not null references debatr.bouts(id) on delete cascade,
  uid        uuid not null,
  side       text not null,
  created_at timestamptz not null default now(),
  primary key (bout_id, uid)
);
create index if not exists votes_time_idx on debatr.votes (created_at);

-- Every rank move and every crowd point, so the weekly boards need no reset job.
create table if not exists debatr.events (
  id         bigint generated always as identity primary key,
  uid        uuid not null,
  bout_id    bigint references debatr.bouts(id) on delete cascade,
  kind       text not null,     -- win, loss, walk, crowd
  delta      int not null,
  created_at timestamptz not null default now()
);
create index if not exists events_uid_idx on debatr.events (uid, created_at);
create index if not exists events_time_idx on debatr.events (created_at);

create table if not exists debatr.reports (
  target_type text not null,    -- turn, bout
  target_id   bigint not null,
  uid         uuid not null,
  created_at  timestamptz not null default now(),
  primary key (target_type, target_id, uid)
);

create table if not exists debatr.blocked (
  term    text primary key,
  pattern text,                 -- a regular expression matched against lower-cased speeches, claims and names
  plain   text                  -- nicknames only: matched as a substring of the letters
);

-- Admin passphrase: only a salted hash is stored. Set it from the SQL editor with
--   select debatr.set_admin_passphrase('your passphrase here');
create table if not exists debatr.admin (
  one boolean primary key default true check (one),
  pass_hash text
);
insert into debatr.admin default values on conflict do nothing;

-- Belt and braces: even if the schema were exposed, no table can be read or written directly.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'debatr' loop
    execute format('alter table debatr.%I enable row level security', t.tablename);
  end loop;
end $$;
revoke all on schema debatr from public;
revoke all on all tables in schema debatr from public;
