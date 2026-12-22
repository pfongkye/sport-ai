import type { DictKey } from '@/lib/i18n/dictionaries/en'
import { addDays, isIsoDate } from '@/lib/plan/dates'

export const MAX_NOTES_LEN = 500

export interface CheckinInput {
  /** Local calendar day, YYYY-MM-DD. */
  date: string
  mood: number
  energy: number
  soreness: number
  sleep_h: number | null
  notes: string | null
}

export type ParseResult = { ok: true; value: CheckinInput } | { ok: false; key: DictKey }

function score(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 5) return null
  return raw
}

/**
 * Validate a check-in body. `today` is the athlete's local date; `date` defaults to it and
 * may not be later than tomorrow (time zone slack), so a check-in can never describe the future.
 */
export function parseCheckin(body: unknown, today: string): ParseResult {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>

  const date = b.date === undefined || b.date === null ? today : b.date
  if (!isIsoDate(date) || date > addDays(today, 1))
    return { ok: false, key: 'api.checkinDateInvalid' }

  const mood = score(b.mood)
  const energy = score(b.energy)
  const soreness = score(b.soreness)
  if (mood === null || energy === null || soreness === null) {
    return { ok: false, key: 'api.checkinInvalid' }
  }

  let sleep_h: number | null = null
  if (b.sleep_h !== undefined && b.sleep_h !== null) {
    if (
      typeof b.sleep_h !== 'number' ||
      !Number.isFinite(b.sleep_h) ||
      b.sleep_h < 0 ||
      b.sleep_h > 24
    ) {
      return { ok: false, key: 'api.checkinSleepInvalid' }
    }
    sleep_h = Math.round(b.sleep_h * 10) / 10
  }

  let notes: string | null = null
  if (b.notes !== undefined && b.notes !== null) {
    if (typeof b.notes !== 'string') return { ok: false, key: 'api.checkinNotesInvalid' }
    const trimmed = b.notes.trim()
    if (trimmed.length > MAX_NOTES_LEN) return { ok: false, key: 'api.checkinNotesInvalid' }
    notes = trimmed || null
  }

  return { ok: true, value: { date, mood, energy, soreness, sleep_h, notes } }
}
