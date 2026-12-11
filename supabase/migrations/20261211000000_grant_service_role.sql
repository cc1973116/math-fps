-- The Edge Function talks to the database as `service_role`.
-- Newer Supabase projects no longer grant table and function access to the
-- API roles automatically, so grant exactly what the function needs.
-- anon and authenticated stay without any access.

grant usage on schema public to service_role;

grant select, insert, update, delete on
  public.classes, public.banned_words, public.allowed_words,
  public.game_sessions, public.scores, public.rate_limits
  to service_role;

grant usage, select on all sequences in schema public to service_role;

grant execute on function
  public.week_start(),
  public.hit_rate_limit(text, integer, integer),
  public.finalize_session(uuid, boolean, text, integer, integer, integer, integer, integer),
  public.leaderboard(text, text, text, integer),
  public.rank_of(integer, text, text, text),
  public.create_class(text, timestamptz)
  to service_role;
