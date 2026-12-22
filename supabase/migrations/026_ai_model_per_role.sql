-- ============================================================
-- Optional model override per AI role (coach, analyst, nutritionist, meal photo analysis).
-- NULL means "use user_settings.ai_model". Overrides use the same provider and API key.
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh) or by hand from the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/026_ai_model_per_role.sql
-- Do NOT use baseline_through for this file: it only records a file as applied without running it.
-- Safe to re-run.
--
-- No grants for `authenticated`/`anon`: since 025 column privileges are explicit, so these columns
-- are readable and writable only by the server (service role, /api/settings/ai/models).
-- ============================================================

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS ai_model_coach     text,
  ADD COLUMN IF NOT EXISTS ai_model_analyst   text,
  ADD COLUMN IF NOT EXISTS ai_model_nutrition text,
  ADD COLUMN IF NOT EXISTS ai_model_meal      text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_settings'::regclass AND conname = 'user_settings_ai_model_roles_check'
  ) THEN
    ALTER TABLE public.user_settings
      ADD CONSTRAINT user_settings_ai_model_roles_check CHECK (
        (ai_model_coach     IS NULL OR char_length(ai_model_coach)     BETWEEN 1 AND 100) AND
        (ai_model_analyst   IS NULL OR char_length(ai_model_analyst)   BETWEEN 1 AND 100) AND
        (ai_model_nutrition IS NULL OR char_length(ai_model_nutrition) BETWEEN 1 AND 100) AND
        (ai_model_meal      IS NULL OR char_length(ai_model_meal)      BETWEEN 1 AND 100)
      );
  END IF;
END $$;
