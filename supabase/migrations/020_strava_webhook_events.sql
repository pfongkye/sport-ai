-- ============================================================
-- Strava webhook events (push subscription inbox)
--
-- POST /api/integrations/strava/webhook stores every event here BEFORE doing any
-- work, because Cloud Run only gives a request CPU while it is being served.
-- Events that could not be processed inside the request time budget stay
-- pending (processed_at IS NULL) and are drained by the next webhook call.
--
-- The unique key makes Strava's retries (it re-sends when it does not get a 200
-- in 2 s) idempotent: the same event is stored once.
--
-- Processed rows older than 7 days are purged by the webhook route itself.
--
-- Service role only: RLS is enabled with NO policies, so anon/authenticated
-- users cannot read or write. The service role bypasses RLS.
--
-- Idempotent: safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.strava_webhook_events (
  id              bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id        bigint      NOT NULL,   -- Strava athlete id that owns the object
  object_type     text        NOT NULL,   -- 'activity' | 'athlete'
  object_id       bigint      NOT NULL,   -- activity id, or athlete id
  aspect_type     text        NOT NULL,   -- 'create' | 'update' | 'delete'
  event_time      bigint      NOT NULL,   -- Strava event_time (epoch seconds)
  subscription_id bigint,
  updates         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  received_at     timestamptz NOT NULL DEFAULT now(),
  processed_at    timestamptz,            -- NULL = still pending
  attempts        integer     NOT NULL DEFAULT 0,
  last_error      text,
  claim_until     bigint      NOT NULL DEFAULT 0,  -- epoch ms; row is being processed until then
  CONSTRAINT strava_webhook_events_dedupe
    UNIQUE (owner_id, object_type, object_id, aspect_type, event_time)
);

-- For databases that ran an earlier draft of this migration.
ALTER TABLE public.strava_webhook_events
  ADD COLUMN IF NOT EXISTS claim_until bigint NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS strava_webhook_events_pending_idx
  ON public.strava_webhook_events (received_at)
  WHERE processed_at IS NULL;

ALTER TABLE public.strava_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.strava_webhook_events FROM anon, authenticated;
