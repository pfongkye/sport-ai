import { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { createClient } from '@/lib/supabase/server'
import { parseCheckin } from '@/lib/checkins/parse'
import { loadRecentCheckins, upsertCheckin } from '@/lib/checkins/store'
import { localDateInTz } from '@/lib/plan/dates'
import { readTzCookie } from '@/lib/plan/request-timezone'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'

export const runtime = 'nodejs'

const DEFAULT_DAYS = 7
const MAX_DAYS = 30

async function today(): Promise<string> {
  const tz = resolveAthleteTimeZone({ cookieTz: await readTzCookie() })
  return localDateInTz(new Date(), tz)
}

/**
 * GET /api/checkins?days=7
 * The signed-in athlete's most recent check-ins, newest first (RLS owner-scoped).
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const raw = Number(new URL(request.url).searchParams.get('days') ?? DEFAULT_DAYS)
  const days = Number.isInteger(raw) && raw >= 1 ? Math.min(raw, MAX_DAYS) : DEFAULT_DAYS
  const checkins = await loadRecentCheckins(supabase, user.id, await today(), days)
  return NextResponse.json({ checkins })
}

/**
 * POST /api/checkins
 * Body: { date?, mood, energy, soreness, sleep_h?, notes? }. Upserts one row per day.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = parseCheckin(body, await today())
  if (!parsed.ok) return apiError(parsed.key, 400)

  const { data, error } = await upsertCheckin(supabase, user.id, parsed.value)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
