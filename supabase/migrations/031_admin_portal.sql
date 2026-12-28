-- ============================================================
-- Admin portal (/admin): global AI keys and per-athlete module access, both editable at runtime.
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh) or by hand from the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/031_admin_portal.sql
-- Do NOT use baseline_through for this file: it only records a file as applied without running it.
-- Safe to re-run.
--
-- Both tables are readable and writable only by the server (service role). RLS is on with no
-- policy and every grant to anon / authenticated is removed, so the browser client cannot touch them.
-- Who may call the admin endpoints is decided in the app by the ADMIN_EMAILS env var, not here.
-- ============================================================

-- One system-wide key per provider, encrypted with encrypt_api_key (migration 007).
-- Precedence at call time: the athlete's own key, then this key, then the *_API_KEY env variable.
CREATE TABLE IF NOT EXISTS public.global_ai_keys (
  provider    text PRIMARY KEY
              CHECK (provider IN ('openai', 'anthropic', 'google', 'mistral', 'openrouter')),
  api_key_enc text NOT NULL,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Module access, edited in the portal. Keyed by lowercase email, so an athlete can be granted before
-- their first sign-in. This table is the ONLY source: the FEATURE_ROUTES_EMAILS and
-- FEATURE_NUTRITION_EMAILS variables are no longer read. No row means no module (fail closed).
-- Carry over the old lists BEFORE deploying, for example:
--   INSERT INTO public.feature_access (email, feature, granted_by)
--   SELECT lower(e), f, 'migration' FROM unnest(ARRAY['you@example.com']) AS e,
--          unnest(ARRAY['routes', 'nutrition']) AS f
--   ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.feature_access (
  email      text NOT NULL CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
  feature    text NOT NULL CHECK (char_length(feature) BETWEEN 1 AND 50),
  granted_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email, feature)
);

ALTER TABLE public.global_ai_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feature_access ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.global_ai_keys FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.feature_access FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.global_ai_keys TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.feature_access TO service_role;
