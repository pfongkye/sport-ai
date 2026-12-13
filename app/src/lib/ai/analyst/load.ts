import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import type { LapSplit } from '@/types/activity'
import { dayBoundsEpoch, isIsoDate } from '@/lib/plan/dates'
import { formatLocalDateTime } from '@/lib/activities/started-at'
import { pickRun, type PickResult, type RunQuery, type SearchableRun } from './search'
import { buildRunSeries, type RawStreams, type RunSeries, type StreamPoint } from './series'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** How many of the newest runs a search looks at. */
const SEARCH_WINDOW = 400

export interface RunRecord extends SearchableRun {
  avgHrBpm: number | null
  /** Laps stored at import time (device or Strava). Empty when the file or sync did not provide any. */
  laps: LapSplit[]
}

const RUN_COLUMNS = 'id, started_at, distance_m, duration_s, avg_hr_bpm, notes, raw_data'

type RunRow = {
  id: string
  started_at: string
  distance_m: number | null
  duration_s: number | null
  avg_hr_bpm: number | null
  notes: string | null
  raw_data: unknown
}

export function toRunRecord(r: RunRow, tz: string): RunRecord {
  const local = formatLocalDateTime(r.started_at, tz)
  return {
    id: r.id,
    startedAt: r.started_at,
    localDate: local.slice(0, 10),
    localTime: local.slice(11, 16),
    distanceM: r.distance_m,
    durationS: r.duration_s,
    avgHrBpm: r.avg_hr_bpm,
    name: r.notes,
    laps: readStoredLaps(r.raw_data),
  }
}

export type ResolveRun =
  | { ok: true; run: RunRecord }
  | { ok: false; error: 'no_run'; message: string }
  | { ok: false; error: 'ambiguous'; message: string; candidates: RunRecord[] }

/** Keep only well-formed laps from `raw_data.laps` (older activities have none). */
export function readStoredLaps(rawData: unknown): LapSplit[] {
  const laps = (rawData as { laps?: unknown } | null)?.laps
  if (!Array.isArray(laps)) return []
  const valid = laps.filter(
    (l): l is LapSplit =>
      !!l &&
      typeof l.lapIndex === 'number' &&
      typeof l.startTimeS === 'number' &&
      typeof l.durationS === 'number' &&
      typeof l.distanceM === 'number'
  )
  // Lap numbers are always 1..N in recorded order, whatever was stored: Strava's lap_index can
  // start at 0 (a table showed "Lap 0"), and other sources may skip numbers. The order the laps
  // were run is the start time; the stored number only breaks a tie.
  return [...valid]
    .sort((a, b) => a.startTimeS - b.startTimeS || a.lapIndex - b.lapIndex)
    .map((l, i) => ({ ...l, lapIndex: i + 1 }))
}

/**
 * The run a tool call is about: a real activity id, else a local calendar day (several runs
 * that day is an error the agent must resolve, never a silent pick), else the most recent run.
 * Descriptions (distance, name, time of day) go through searchRuns first.
 */
export async function resolveRun(
  supabase: SupabaseClient<Database>,
  userId: string,
  input: { activityId?: string | null; date?: string | null },
  tz: string
): Promise<ResolveRun> {
  const activityId = input.activityId && UUID_RE.test(input.activityId) ? input.activityId : null
  const date = isIsoDate(input.date) ? input.date : null

  if (activityId) {
    const { data } = await supabase
      .from('activities')
      .select(RUN_COLUMNS)
      .eq('user_id', userId)
      .eq('sport_type', 'run')
      .eq('id', activityId)
      .limit(1)
    const row = data?.[0]
    return row ? { ok: true, run: toRunRecord(row, tz) } : { ok: false, error: 'no_run', message: 'No run with that id.' }
  }

  const { runs } = await loadRuns(supabase, userId, tz, { date })
  const picked = pickRun(runs, { ...EMPTY_QUERY, date })
  if (picked.kind === 'single') return { ok: true, run: picked.run }
  if (picked.kind === 'ambiguous') {
    return {
      ok: false,
      error: 'ambiguous',
      message: `There are ${runs.length} runs on ${date}. Show the list to the athlete and ask which one; do not pick.`,
      candidates: picked.candidates,
    }
  }
  return { ok: false, error: 'no_run', message: date ? `No run found on ${date}.` : 'No runs found.' }
}

export const EMPTY_QUERY: RunQuery = {
  distanceM: null,
  durationS: null,
  text: null,
  date: null,
  dateFrom: null,
  dateTo: null,
  timeOfDay: null,
  startTime: null,
}

/** The newest runs (optionally inside a local date range), newest first. */
async function loadRuns(
  supabase: SupabaseClient<Database>,
  userId: string,
  tz: string,
  range: { date?: string | null; dateFrom?: string | null; dateTo?: string | null }
): Promise<{ runs: RunRecord[] }> {
  let query = supabase.from('activities').select(RUN_COLUMNS).eq('user_id', userId).eq('sport_type', 'run')
  const from = isIsoDate(range.date) ? range.date : isIsoDate(range.dateFrom) ? range.dateFrom : null
  const to = isIsoDate(range.date) ? range.date : isIsoDate(range.dateTo) ? range.dateTo : null
  if (from) query = query.gte('started_at', new Date(dayBoundsEpoch(from, tz)[0] * 1000).toISOString())
  if (to) query = query.lte('started_at', new Date(dayBoundsEpoch(to, tz)[1] * 1000 - 1).toISOString())
  const { data } = await query.order('started_at', { ascending: false }).limit(SEARCH_WINDOW)
  return { runs: (data ?? []).map((r) => toRunRecord(r, tz)) }
}

/** The `limit` most recent runs, newest first. */
export async function listRecentRuns(
  supabase: SupabaseClient<Database>,
  userId: string,
  tz: string,
  limit: number
): Promise<RunRecord[]> {
  const { runs } = await loadRuns(supabase, userId, tz, {})
  return runs.slice(0, limit)
}

/** Find a run from a description. See search.ts for when one run is returned and when the athlete is asked. */
export async function searchRuns(
  supabase: SupabaseClient<Database>,
  userId: string,
  query: RunQuery,
  tz: string
): Promise<PickResult<RunRecord>> {
  const { runs } = await loadRuns(supabase, userId, tz, query)
  return pickRun(runs, query)
}

/** Read the activity's streams and build the distance series. null when there is no GPS and no pace stream. */
export async function loadRunSeries(
  supabase: SupabaseClient<Database>,
  userId: string,
  activityId: string
): Promise<RunSeries | null> {
  const { data } = await supabase
    .from('activity_streams')
    .select('stream_type, data')
    .eq('activity_id', activityId)
    .eq('user_id', userId)
    .in('stream_type', ['latlng', 'pace', 'heartrate', 'altitude', 'cadence'])

  const streams: RawStreams = {}
  for (const row of data ?? []) {
    streams[row.stream_type as keyof RawStreams] = row.data as unknown as StreamPoint[]
  }
  return buildRunSeries(streams)
}
