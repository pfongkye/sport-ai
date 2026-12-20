-- ============================================================
-- Per-athlete AI gateway key: allow ai_provider = 'openrouter' and keep the encrypted key
-- out of reach of the browser client.
--
-- Applied manually, NOT auto-run. From the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/025_openrouter_provider.sql
-- Safe to re-run.
--
-- 1. The ai_provider CHECK (inline in 007, auto-named) is found by catalog lookup, dropped
--    and recreated with 'openrouter'.
-- 2. ai_api_key_enc is no longer readable or writable by `authenticated` / `anon` (the
--    cookie-bound Supabase client). The key is written and read only by the server with the
--    service role (`/api/settings/ai`, `resolveUserAISettings`). RLS stays owner-only.
--    Postgres column privileges only work when the table-level grant is removed first, so
--    the other columns are granted back explicitly. Every browser-side query already lists
--    its columns (none selects `*` or the key).
-- ============================================================

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.user_settings'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%ai_provider%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_settings DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.user_settings
  ADD CONSTRAINT user_settings_ai_provider_check
  CHECK (ai_provider IN ('openai', 'anthropic', 'google', 'mistral', 'openrouter'));

REVOKE SELECT, INSERT, UPDATE ON public.user_settings FROM anon, authenticated;

GRANT SELECT (user_id, ai_provider, ai_model, units, language, timezone, updated_at)
  ON public.user_settings TO authenticated;
GRANT INSERT (user_id, ai_provider, ai_model, units, language, timezone)
  ON public.user_settings TO authenticated;
GRANT UPDATE (ai_provider, ai_model, units, language, timezone)
  ON public.user_settings TO authenticated;
