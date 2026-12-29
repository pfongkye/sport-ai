-- ============================================================
-- AI usage limits managed in the admin portal (/admin).
--
-- Applied manually, NOT auto-run (migrate.yml or `docker exec -i sportai-db psql -U postgres -d postgres
-- -v ON_ERROR_STOP=1 < supabase/migrations/033_ai_usage_limits.sql`). Safe to re-run.
--
-- The cap counts AI requests per athlete and UTC day, only for athletes WITHOUT their own API key (it
-- protects the global key). No row, no global cap: unlimited, as before. All objects are server only (RLS
-- on, no policy, no grant to anon / authenticated).
--   app_settings    key/value store for portal settings (global daily cap, default models, ...)
--   ai_user_limits  per-athlete override of the global cap (0 blocks AI, NULL cap = use the global one)
--   ai_usage        calls per athlete and day
--   claim_ai_call   atomic "count one call unless the cap is reached"
-- ============================================================

CREATE TABLE IF NOT EXISTS public.app_settings (
  key        text PRIMARY KEY CHECK (char_length(key) BETWEEN 1 AND 100),
  value      jsonb NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_user_limits (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  daily_cap  int CHECK (daily_cap IS NULL OR daily_cap BETWEEN 0 AND 100000),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day     date NOT NULL,
  calls   int  NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE OR REPLACE FUNCTION public.claim_ai_call(p_user_id uuid, p_cap int, p_day date)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  n int;
BEGIN
  IF p_cap IS NULL OR p_cap <= 0 THEN
    RETURN false;
  END IF;
  INSERT INTO public.ai_usage (user_id, day, calls) VALUES (p_user_id, p_day, 1)
  ON CONFLICT (user_id, day) DO UPDATE SET calls = ai_usage.calls + 1
    WHERE ai_usage.calls < p_cap
  RETURNING calls INTO n;
  RETURN n IS NOT NULL;
END;
$$;

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_user_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_settings, public.ai_user_limits, public.ai_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_settings, public.ai_user_limits, public.ai_usage TO service_role;
REVOKE ALL ON FUNCTION public.claim_ai_call(uuid, int, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_call(uuid, int, date) TO service_role;
