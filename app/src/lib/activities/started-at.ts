import { tzOffsetMs } from '@/lib/plan/dates'

/**
 * Normalise the `startedAt` string a model sends to the `addActivity` chat tool
 * into a UTC ISO instant.
 *
 * Models usually emit local wall-clock time ("2026-12-07T12:00", "2026-12-07 12:00:00")
 * which `z.string().datetime()` rejects (it needs `Z` or an offset), so the tool
 * failed on every "today at noon" request. Strings with an explicit `Z`/offset are
 * taken as given; strings without one are read as wall-clock time in `timeZone`
 * (the athlete's zone), DST-safe.
 */

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/
const OFFSET_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)$/i

export const STARTED_AT_FORMAT_HINT =
  'startedAt must be the local date and time in the athlete\'s time zone as YYYY-MM-DDTHH:mm (for example 2026-12-07T12:00), including the time of day. Ask the athlete for the time if they did not give one.'

/** Wall-clock `YYYY-MM-DD HH:mm:ss` in `tz` → epoch ms. Two passes handle DST edges. */
function zonedToEpochMs(
  [y, mo, d, h, mi, s]: number[],
  tz: string
): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s)
  const first = guess - tzOffsetMs(guess, tz)
  return guess - tzOffsetMs(first, tz)
}

/** Returns a UTC ISO string, or null when the input is not a usable date-time. */
export function normalizeStartedAt(input: string, timeZone: string | null | undefined): string | null {
  const raw = input.trim()
  if (OFFSET_RE.test(raw)) {
    const ms = new Date(raw.replace(' ', 'T').replace(/\s+/g, '')).getTime()
    return Number.isNaN(ms) ? null : new Date(ms).toISOString()
  }
  const m = LOCAL_RE.exec(raw)
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1, 6).map(Number)
  const s = m[6] ? Number(m[6]) : 0
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null
  // Reject impossible calendar days (e.g. 2026-02-31) instead of letting Date roll over.
  const check = new Date(Date.UTC(y, mo - 1, d))
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null
  let tz = timeZone || 'UTC'
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
  } catch {
    tz = 'UTC'
  }
  return new Date(zonedToEpochMs([y, mo, d, h, mi, s], tz)).toISOString()
}

/** `YYYY-MM-DD HH:mm` of `instant` in `tz`, for reading a draft back to the athlete. */
export function formatLocalDateTime(instant: string, timeZone: string | null | undefined): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'UTC',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(instant))
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`
}
