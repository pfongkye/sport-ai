-- ============================================================
-- Record when an athlete chose their AI settings themselves (user_settings.ai_model_chosen).
--
-- Applied manually, NOT auto-run (migrate.yml or `docker exec -i sportai-db psql -U postgres -d postgres
-- -v ON_ERROR_STOP=1 < supabase/migrations/034_ai_model_chosen.sql`). Safe to re-run.
--
-- Why: the admin default models (portal) apply only to athletes who never chose a model. Until now that was
-- guessed from "the saved model equals the built-in default", which wrongly treats an athlete who picked
-- the default on purpose as not having chosen. The app now sets this flag on every save from the athlete's
-- AI settings form, whatever the value, and clears it when they remove their settings.
--
-- Backfill: an athlete counts as having chosen when their saved model is not the built-in default of their
-- provider (keep these four values in sync with DEFAULT_MODELS in app/src/lib/ai/models.ts), or they saved
-- their own API key, or any per-role model. The ambiguous case (default model, nothing else) stays false.
--
-- Server only: no column grant to anon / authenticated (025 made grants explicit), written and read with
-- the service role.
-- ============================================================

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS ai_model_chosen boolean NOT NULL DEFAULT false;

UPDATE public.user_settings
SET ai_model_chosen = true
WHERE NOT ai_model_chosen
  AND (
    ai_api_key_enc IS NOT NULL
    OR ai_model_coach IS NOT NULL
    OR ai_model_analyst IS NOT NULL
    OR ai_model_nutrition IS NOT NULL
    OR ai_model_meal IS NOT NULL
    OR ai_model_habits IS NOT NULL
    OR ai_model IS DISTINCT FROM CASE ai_provider
      WHEN 'openai' THEN 'gpt-4o'
      WHEN 'anthropic' THEN 'claude-3-5-sonnet-20241022'
      WHEN 'google' THEN 'gemini-1.5-pro'
      WHEN 'mistral' THEN 'mistral-large-latest'
      WHEN 'openrouter' THEN 'mistralai/mistral-small-2603'
    END
  );
