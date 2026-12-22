-- ============================================================
-- Optional model override for the habits and replan agent (5th AI role).
-- NULL means "use user_settings.ai_model". Same provider and API key.
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh) or by hand from the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/028_ai_model_habits.sql
-- Do NOT use baseline_through for this file: it only records a file as applied without running it.
-- Safe to re-run. Requires 026 (the roles check constraint).
--
-- No grants for `authenticated`/`anon`: since 025 column privileges are explicit, so this column
-- is readable and writable only by the server (service role, /api/settings/ai/models).
-- ============================================================

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS ai_model_habits text;

-- Replace the roles check so it also covers the new column (drop + add, in one transaction-safe block).
ALTER TABLE public.user_settings DROP CONSTRAINT IF EXISTS user_settings_ai_model_roles_check;
ALTER TABLE public.user_settings
  ADD CONSTRAINT user_settings_ai_model_roles_check CHECK (
    (ai_model_coach     IS NULL OR char_length(ai_model_coach)     BETWEEN 1 AND 100) AND
    (ai_model_analyst   IS NULL OR char_length(ai_model_analyst)   BETWEEN 1 AND 100) AND
    (ai_model_nutrition IS NULL OR char_length(ai_model_nutrition) BETWEEN 1 AND 100) AND
    (ai_model_meal      IS NULL OR char_length(ai_model_meal)      BETWEEN 1 AND 100) AND
    (ai_model_habits    IS NULL OR char_length(ai_model_habits)    BETWEEN 1 AND 100)
  );
