-- MATH FPS — leaderboard schema
-- Security model: the browser never talks to these tables. Every read and write goes
-- through the `api` Edge Function, which uses the service role. RLS is enabled with no
-- policies, and anon/authenticated lose all privileges, so the public anon key can do nothing.

-- ---------------------------------------------------------------------------
-- Classes (created by hand by the admin, see create_class below)
-- Code alphabet excludes look-alikes: 0 O 1 I L
-- ---------------------------------------------------------------------------
create table public.classes (
  code        text primary key check (code ~ '^[A-HJKMNP-Z2-9]{6}$'),
  label       text not null check (char_length(label) between 1 and 20),
  is_active   boolean not null default true,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Nickname word lists (never sent to the browser)
-- ---------------------------------------------------------------------------
create table public.banned_words (
  word        text primary key,
  source      text not null default 'manual',
  created_at  timestamptz not null default now()
);

create table public.allowed_words (
  word        text primary key,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Game sessions: created when a game starts; the nickname is bound here.
-- ---------------------------------------------------------------------------
create table public.game_sessions (
  id            uuid primary key default gen_random_uuid(),
  seed          bigint      not null check (seed between 0 and 4294967295),
  mode          text        not null check (mode in ('addsub', 'mul', 'mixed')),
  nickname      text        not null check (char_length(nickname) between 1 and 10),
  class_code    text        references public.classes(code),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text        not null default 'active'
                check (status in ('active', 'submitted', 'rejected')),
  reject_reason text,
  ip_hash       text
);
create index game_sessions_started_idx on public.game_sessions (started_at);

-- ---------------------------------------------------------------------------
-- Scores: written only by finalize_session(), after the server replayed the run.
-- Kept permanently.
-- ---------------------------------------------------------------------------
create table public.scores (
  id          bigint generated always as identity primary key,
  session_id  uuid        not null unique references public.game_sessions(id),
  nickname    text        not null,
  mode        text        not null,
  class_code  text        references public.classes(code),
  score       integer     not null check (score >= 0),
  wave        smallint    not null check (wave >= 1),
  solved      smallint    not null check (solved >= 0),
  wrong       smallint    not null check (wrong >= 0),
  duration_ms integer     not null check (duration_ms >= 0),
  is_hidden   boolean     not null default false,   -- admin can hide an entry
  created_at  timestamptz not null default now()
);
create index scores_score_idx       on public.scores (score desc) where not is_hidden;
create index scores_mode_score_idx  on public.scores (mode, score desc) where not is_hidden;
create index scores_class_score_idx on public.scores (class_code, score desc) where not is_hidden;
create index scores_created_idx     on public.scores (created_at desc);

-- ---------------------------------------------------------------------------
-- Rate limiting (fixed window per key)
-- ---------------------------------------------------------------------------
create table public.rate_limits (
  key          text        not null,
  window_start timestamptz not null,
  count        integer     not null default 1,
  primary key (key, window_start)
);

-- ---------------------------------------------------------------------------
-- Lock everything down: no direct access for anon / authenticated.
-- ---------------------------------------------------------------------------
alter table public.classes       enable row level security;
alter table public.banned_words  enable row level security;
alter table public.allowed_words enable row level security;
alter table public.game_sessions enable row level security;
alter table public.scores        enable row level security;
alter table public.rate_limits   enable row level security;

revoke all on public.classes, public.banned_words, public.allowed_words,
              public.game_sessions, public.scores, public.rate_limits
  from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Functions (service role only)
-- ---------------------------------------------------------------------------

-- Start of the current leaderboard week: Monday 00:00 Taiwan time.
create or replace function public.week_start()
returns timestamptz
language sql stable
set search_path = public
as $$
  select date_trunc('week', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
$$;

-- Returns true while `key` is under `p_limit` hits in the current window.
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  c integer;
begin
  insert into rate_limits (key, window_start, count) values (p_key, w, 1)
  on conflict (key, window_start) do update set count = rate_limits.count + 1
  returning count into c;

  if random() < 0.02 then
    delete from rate_limits where window_start < now() - interval '1 hour';
  end if;

  return c <= p_limit;
end;
$$;

-- Atomically closes a session and (if accepted) writes its score.
-- Returns 'ok', 'rejected', or 'not_active' (already submitted / unknown session).
create or replace function public.finalize_session(
  p_session_id  uuid,
  p_accepted    boolean,
  p_reason      text,
  p_score       integer,
  p_wave        integer,
  p_solved      integer,
  p_wrong       integer,
  p_duration_ms integer
)
returns text
language plpgsql
set search_path = public
as $$
declare
  s game_sessions%rowtype;
begin
  update game_sessions
     set status = case when p_accepted then 'submitted' else 'rejected' end,
         reject_reason = case when p_accepted then null else left(p_reason, 200) end,
         finished_at = now()
   where id = p_session_id and status = 'active'
  returning * into s;

  if not found then
    return 'not_active';
  end if;

  if not p_accepted then
    return 'rejected';
  end if;

  insert into scores (session_id, nickname, mode, class_code, score, wave, solved, wrong, duration_ms)
  values (s.id, s.nickname, s.mode, s.class_code, p_score, p_wave, p_solved, p_wrong, p_duration_ms);

  return 'ok';
end;
$$;

-- Leaderboard: best score per nickname (per class for the class board).
--   p_scope: 'week' | 'all' | 'class'     p_mode: null = all modes
create or replace function public.leaderboard(
  p_scope text,
  p_mode  text default null,
  p_class text default null,
  p_limit integer default 20
)
returns table (nickname text, score integer, wave smallint, mode text, created_at timestamptz)
language sql stable
set search_path = public
as $$
  select t.nickname, t.score, t.wave, t.mode, t.created_at
  from (
    select distinct on (s.nickname) s.nickname, s.score, s.wave, s.mode, s.created_at
    from scores s
    where not s.is_hidden
      and (p_mode is null or s.mode = p_mode)
      and (p_scope <> 'week'  or s.created_at >= week_start())
      and (p_scope <> 'class' or s.class_code = p_class)
    order by s.nickname, s.score desc, s.created_at asc
  ) t
  order by t.score desc, t.created_at asc
  limit least(greatest(p_limit, 1), 50);
$$;

-- Rank a score would have on a board (1 = first), counting best-per-nickname
-- and excluding the player's own nickname.
create or replace function public.rank_of(
  p_score    integer,
  p_nickname text,
  p_scope    text,
  p_class    text default null
)
returns integer
language sql stable
set search_path = public
as $$
  select 1 + count(*)::integer
  from (
    select s.nickname, max(s.score) as best
    from scores s
    where not s.is_hidden
      and s.nickname <> p_nickname
      and (p_scope <> 'week'  or s.created_at >= week_start())
      and (p_scope <> 'class' or s.class_code = p_class)
    group by s.nickname
  ) b
  where b.best > p_score;
$$;

-- Admin helper (run in the SQL editor):
--   select create_class('三年二班', '2027-01-31');
create or replace function public.create_class(p_label text, p_expires_at timestamptz)
returns text
language plpgsql
set search_path = public
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  c text;
begin
  loop
    select string_agg(substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1), '')
      into c from generate_series(1, 6);
    begin
      insert into classes (code, label, expires_at) values (c, p_label, p_expires_at);
      return c;
    exception when unique_violation then
      -- try another code
    end;
  end loop;
end;
$$;

revoke execute on function public.week_start(), public.hit_rate_limit(text, integer, integer),
  public.finalize_session(uuid, boolean, text, integer, integer, integer, integer, integer),
  public.leaderboard(text, text, text, integer), public.rank_of(integer, text, text, text),
  public.create_class(text, timestamptz)
  from public, anon, authenticated;
