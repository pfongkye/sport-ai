import { localDateInTz } from '@/lib/plan/dates'
import { readTzCookie } from '@/lib/plan/request-timezone'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'

/** The athlete's local date (`YYYY-MM-DD`) for this request, from the time-zone cookie. */
export async function isoDateInTz(): Promise<string> {
  const tz = resolveAthleteTimeZone({ cookieTz: await readTzCookie() })
  return localDateInTz(new Date(), tz)
}
