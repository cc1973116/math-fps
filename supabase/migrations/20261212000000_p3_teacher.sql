-- P3: teaching stats with each score, and a self-service teacher area.

-- ---------------------------------------------------------------------------
-- Teaching stats per run, from the server's replay:
--   {"ops": {"+": {"c":3,"w":1,"m":0}, "-": {...}, "×": {...}},
--    "mistakes": {"carry": 1, ...}, "level": 1}
-- Scores from before P3 have none.
-- ---------------------------------------------------------------------------
alter table public.scores add column if not exists stats jsonb;

-- ---------------------------------------------------------------------------
-- Classes: a teacher manages a class with an admin key. Only its SHA-256 is stored.
-- ---------------------------------------------------------------------------
alter table public.classes add column if not exists teacher_key_hash text
  check (teacher_key_hash ~ '^[0-9a-f]{64}$');
alter table public.classes add column if not exists created_via text not null default 'admin'
  check (created_via in ('admin', 'teacher'));
alter table public.classes add column if not exists creator_ip_hash text;

create index if not exists scores_class_created_idx on public.scores (class_code, created_at desc);

-- ---------------------------------------------------------------------------
-- finalize_session: now also stores the stats.
-- ---------------------------------------------------------------------------
drop function if exists public.finalize_session(uuid, boolean, text, integer, integer, integer, integer, integer);

create or replace function public.finalize_session(
  p_session_id  uuid,
  p_accepted    boolean,
  p_reason      text,
  p_score       integer,
  p_wave        integer,
  p_solved      integer,
  p_wrong       integer,
  p_duration_ms integer,
  p_stats       jsonb default null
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

  insert into scores (session_id, nickname, mode, class_code, score, wave, solved, wrong, duration_ms, stats)
  values (s.id, s.nickname, s.mode, s.class_code, p_score, p_wave, p_solved, p_wrong, p_duration_ms, p_stats);

  return 'ok';
end;
$$;

-- ---------------------------------------------------------------------------
-- create_class: the admin's helper still works with two arguments;
-- the teacher area also passes the key hash.
--   select create_class('三年二班', '2027-07-31');
-- ---------------------------------------------------------------------------
drop function if exists public.create_class(text, timestamptz);

create or replace function public.create_class(
  p_label            text,
  p_expires_at       timestamptz,
  p_teacher_key_hash text default null,
  p_creator_ip_hash  text default null
)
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
      insert into classes (code, label, expires_at, teacher_key_hash, created_via, creator_ip_hash)
      values (c, p_label, p_expires_at, p_teacher_key_hash,
              case when p_teacher_key_hash is null then 'admin' else 'teacher' end, p_creator_ip_hash);
      return c;
    exception when unique_violation then
      -- try another code
    end;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- reset_teacher_key: the admin gives a class a new admin key (for classes made by
-- hand, or when a teacher lost theirs). Returns the key once; only its hash is kept.
--   select reset_teacher_key('K7M3QX');
-- Must match supabase/functions/_shared/teacher.js (alphabet, length, hash prefix).
-- ---------------------------------------------------------------------------
create or replace function public.reset_teacher_key(p_code text)
returns text
language plpgsql
set search_path = public
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea;
  k text := '';
  b integer;
  i integer := 0;
begin
  if not exists (select 1 from classes where code = upper(p_code)) then
    raise exception 'class % not found', p_code;
  end if;
  while length(k) < 10 loop
    -- gen_random_uuid() uses a cryptographically strong random source.
    bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    for i in 0..15 loop
      b := get_byte(bytes, i);
      -- skip the version/variant bytes of the UUID and keep characters uniform
      if i not in (6, 8) and b < 248 and length(k) < 10 then
        k := k || substr(alphabet, 1 + (b % 31), 1);
      end if;
    end loop;
  end loop;
  update classes
     set teacher_key_hash = encode(sha256(convert_to('mathfps-teacher:' || k, 'UTF8')), 'hex')
   where code = upper(p_code);
  return substr(k, 1, 5) || '-' || substr(k, 6);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges: service role only (see 20261211000000_grant_service_role.sql).
-- ---------------------------------------------------------------------------
revoke execute on function
  public.finalize_session(uuid, boolean, text, integer, integer, integer, integer, integer, jsonb),
  public.create_class(text, timestamptz, text, text),
  public.reset_teacher_key(text)
  from public, anon, authenticated;

grant execute on function
  public.finalize_session(uuid, boolean, text, integer, integer, integer, integer, integer, jsonb),
  public.create_class(text, timestamptz, text, text),
  public.reset_teacher_key(text)
  to service_role;
