-- ============================================================
-- Connectors (Garmin, COROS, ...): one OAuth connection per athlete and provider.
--   connector_connections  encrypted OAuth tokens + display info
--
-- Strava keeps its own table (strava_connections, 011) and its webhook. This table is for the
-- connectors added after it. Tokens are encrypted with the same pgcrypto RPCs (encrypt_api_key /
-- decrypt_api_key, service_role only). The app writes through the service role; the athlete can
-- read and delete own rows (to see "connected" and to disconnect).
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh) or by hand from the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/036_connector_connections.sql
-- Safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.connector_connections (
  user_id           uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider          text        NOT NULL,
  -- The provider's own id for the athlete (Garmin userId, COROS openId).
  external_user_id  text,
  access_token_enc  text        NOT NULL,
  refresh_token_enc text,
  -- Unix epoch seconds when the access token expires. NULL = no expiry known.
  expires_at        bigint,
  scope             text,
  -- Name shown in Settings (non-sensitive). May stay NULL: not every provider returns one.
  display_name      text,
  last_synced_at    timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider),
  CONSTRAINT connector_connections_provider_check CHECK (provider IN ('garmin', 'coros'))
);

ALTER TABLE public.connector_connections ENABLE ROW LEVEL SECURITY;

-- Owner can read and delete. No insert / update policy: tokens are only written by the server
-- with the service role, so an athlete cannot plant a token row through the API.
DROP POLICY IF EXISTS "connectors: users can view own" ON public.connector_connections;
CREATE POLICY "connectors: users can view own"
  ON public.connector_connections FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "connectors: users can delete own" ON public.connector_connections;
CREATE POLICY "connectors: users can delete own"
  ON public.connector_connections FOR DELETE
  USING (auth.uid() = user_id);

-- The token columns must not be readable with the anon / authenticated key, even by the owner.
REVOKE SELECT ON public.connector_connections FROM anon, authenticated;
GRANT SELECT (user_id, provider, external_user_id, scope, display_name, last_synced_at, created_at)
  ON public.connector_connections TO authenticated;
GRANT DELETE ON public.connector_connections TO authenticated;

DROP TRIGGER IF EXISTS connector_connections_updated_at ON public.connector_connections;
CREATE TRIGGER connector_connections_updated_at
  BEFORE UPDATE ON public.connector_connections
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();
