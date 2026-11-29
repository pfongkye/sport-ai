import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import {
  isKnownAthlete,
  parseWebhookEvent,
  processPending,
  recordEvent,
  safeEqual,
} from '@/lib/integrations/strava/webhook'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Strava needs a 200 within 2 s; processing stops after ~1.5 s (see lib/.../webhook.ts).
export const maxDuration = 10

const MAX_BODY_BYTES = 16 * 1024

/**
 * GET /api/integrations/strava/webhook
 * Subscription handshake: Strava calls it with hub.mode, hub.verify_token and
 * hub.challenge when a subscription is created. Echo the challenge as JSON.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const expected = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN
  const token = params.get('hub.verify_token')
  const challenge = params.get('hub.challenge')
  if (
    !expected ||
    params.get('hub.mode') !== 'subscribe' ||
    !token ||
    !challenge ||
    !safeEqual(token, expected)
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  return NextResponse.json({ 'hub.challenge': challenge })
}

/**
 * POST /api/integrations/strava/webhook
 * Receives activity/athlete events. No user session: Strava calls it. The event is
 * stored first, then processed inside the request budget (Cloud Run gives no CPU
 * after the response); anything unfinished is drained on the next call.
 */
export async function POST(request: Request) {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }
  let raw: string
  try {
    raw = await request.text()
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const event = parseWebhookEvent(body)
  if (!event) {
    return NextResponse.json({ error: 'Invalid event payload' }, { status: 400 })
  }

  // Strava events are unsigned. The subscription id is a filter, not authentication
  // (a small guessable integer). It cannot be required: it is only known after the
  // subscription exists, and creating it needs the GET handshake first. The dangerous
  // event (deauthorization) is therefore verified against Strava before it deletes.
  const expectedSub = process.env.STRAVA_WEBHOOK_SUBSCRIPTION_ID
  if (expectedSub && String(event.subscription_id) !== expectedSub.trim()) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  try {
    const admin = await createAdminClient()
    // Unknown athletes are ignored anyway: do not store them (bounds forged-event noise).
    if (!(await isKnownAthlete(admin, event.owner_id))) {
      return NextResponse.json({ received: true })
    }
    const row = await recordEvent(admin, event)
    await processPending(admin, row)
  } catch (err) {
    // Not stored: let Strava retry (it re-sends on non-200).
    console.error('[strava-webhook] failed', err)
    return NextResponse.json({ error: 'Failed to store event' }, { status: 500 })
  }
  return NextResponse.json({ received: true })
}
