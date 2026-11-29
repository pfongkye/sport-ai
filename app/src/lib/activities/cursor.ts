/**
 * Opaque keyset cursor for the activities feed, ordered by (started_at desc, id desc).
 * The cursor is base64url(JSON [started_at, id]) of the LAST row of a page. `started_at` is kept
 * exactly as the database returned it, so sub-millisecond precision is not lost at page borders.
 */

export const ACTIVITIES_PAGE_SIZE = 20
export const ACTIVITIES_MAX_PAGE_SIZE = 100

export interface ActivityCursor {
  startedAt: string
  /** null only for a legacy cursor (a plain timestamp): keyset on started_at alone. */
  id: string | null
}

// Strict shapes: these values are interpolated into a PostgREST `or()` filter, so nothing else
// (commas, parentheses, dots outside a fraction) may get through.
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/
const ID_RE = /^[0-9a-fA-F-]{8,40}$/

export function encodeActivityCursor(row: { started_at: string; id: string }): string {
  return Buffer.from(JSON.stringify([row.started_at, row.id])).toString('base64url')
}

/** Returns null when the cursor is malformed. Accepts the legacy plain timestamp too. */
export function decodeActivityCursor(raw: string): ActivityCursor | null {
  if (TIMESTAMP_RE.test(raw) && !Number.isNaN(Date.parse(raw))) return { startedAt: raw, id: null }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
    if (!Array.isArray(parsed) || parsed.length !== 2) return null
    const [startedAt, id] = parsed
    if (typeof startedAt !== 'string' || typeof id !== 'string') return null
    if (!TIMESTAMP_RE.test(startedAt) || Number.isNaN(Date.parse(startedAt))) return null
    if (!ID_RE.test(id)) return null
    return { startedAt, id }
  } catch {
    return null
  }
}

/** PostgREST `or()` expression selecting the rows strictly after the cursor. */
export function cursorFilter(c: ActivityCursor): string {
  if (c.id === null) return `started_at.lt.${c.startedAt}`
  return `started_at.lt.${c.startedAt},and(started_at.eq.${c.startedAt},id.lt.${c.id})`
}

/** Splits `limit + 1` fetched rows into the page and the cursor of its last row (null on the last page). */
export function paginateRows<T extends { started_at: string; id: string }>(
  rows: T[],
  limit: number
): { rows: T[]; nextCursor: string | null } {
  if (rows.length <= limit) return { rows, nextCursor: null }
  const page = rows.slice(0, limit)
  return { rows: page, nextCursor: encodeActivityCursor(page[page.length - 1]) }
}
