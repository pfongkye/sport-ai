import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runWeeklyHabits } from '@/lib/plan/weekly-run-service'

export const runtime = 'nodejs'
// A tick handles at most 20 athletes inside a 240 s budget; stays under this limit.
export const maxDuration = 300

const digest = (v: string) => createHash('sha256').update(v).digest()

/** Constant-time comparison of two secrets (hashed to equal length first). */
function tokenMatches(given: string, secret: string): boolean {
  return timingSafeEqual(digest(given), digest(secret))
}

/**
 * POST /api/cron/weekly-habits
 * Called hourly by the GitHub Actions workflow `weekly-habits.yml` (or Cloud Scheduler) with
 * `Authorization: Bearer <CRON_SECRET>`. No cookies or session. Runs the weekly recommendation for the
 * athletes whose week is due, retries failed runs and catches up runs missed while the app was down.
 * It stores PREVIEWS only and never changes a session.
 * 503 when CRON_SECRET is not configured (nothing runs), 401 on a missing or wrong token.
 * 200 `{processed, succeeded, failed, gaveUp, skipped}`.
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'Cron is not configured' }, { status: 503 })

  const header = request.headers.get('authorization') ?? ''
  const match = /^Bearer (.+)$/.exec(header)
  if (!match || !tokenMatches(match[1], secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const summary = await runWeeklyHabits()
    return NextResponse.json(summary, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[cron/weekly-habits] tick failed', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Weekly run failed' }, { status: 500 })
  }
}
