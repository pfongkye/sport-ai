import { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { createClient } from '@/lib/supabase/server'
import {
  DEFAULT_WINDOW_DAYS,
  EnergyAvailabilityQueryError,
  MAX_WINDOW_DAYS,
  loadEnergyAvailability,
} from '@/lib/athlete/energy-availability-service'
import { readTzCookie } from '@/lib/plan/request-timezone'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'

export const runtime = 'nodejs'

/**
 * GET /api/athlete/energy-availability?days=7
 * `days` is a whole number from 1 to 28 (default 7); anything else is 400. The window is the `days`
 * complete local days that end yesterday (see `energy-availability-service.ts`).
 * 200 `EnergyAvailabilityResult`: `status: 'ok'` with the value, per-day values, reference points,
 * inputs and data quality, or `status: 'unavailable'` with `reason` (`consent` | `missing_inputs`)
 * and the `missing` inputs. 401 signed out. 400 invalid `days`. 500 a read failed.
 * Read with the signed-in client (RLS). Logs hold the user id, counts and a Postgres code only (Req 7.6).
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const raw = new URL(request.url).searchParams.get('days')
  let days = DEFAULT_WINDOW_DAYS
  if (raw !== null) {
    days = /^\d{1,3}$/.test(raw) ? Number(raw) : Number.NaN
    if (!Number.isInteger(days) || days < 1 || days > MAX_WINDOW_DAYS) {
      return apiError('api.energyAvailabilityInvalidDays', 400)
    }
  }

  const tz = resolveAthleteTimeZone({ cookieTz: await readTzCookie() })
  try {
    const result = await loadEnergyAvailability(supabase, user.id, { days, tz })
    console.log('[athlete/energy-availability]', {
      userId: user.id,
      status: result.status,
      days,
      ...(result.status === 'ok'
        ? {
            daysUsed: result.daysUsed,
            logs: result.quality.logsCounted,
            logsWithoutKcal: result.quality.logsWithoutKcal,
            activities: result.quality.activitiesCounted,
          }
        : { reason: result.reason }),
    })
    return NextResponse.json(result)
  } catch (e) {
    const pg = e instanceof EnergyAvailabilityQueryError ? e.pg : null
    console.error('[athlete/energy-availability] read failed', { userId: user.id, pg })
    const missing = pg === '42P01' || pg === 'PGRST205'
    return missing
      ? apiError('api.athleteMetricsMigrationMissing', 500, { code: 'db_migration_missing' })
      : apiError('api.athleteMetricsFailed', 500)
  }
}
