import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import type { LapSplit } from '@/types/activity'
import { dayBoundsEpoch, isIsoDate, localDateInTz } from '@/lib/plan/dates'
import { buildRunSeries, type RawStreams, type RunSeries, type StreamPoint } from './series'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface RunRecord {
  id: string
  startedAt: string
  /** Local calendar day of the start, in the athlete's time zone. */
  localDate: string
  distanceM: number | null
  durationS: number | null
  avgHrBpm: number | null
  /** Laps stored at import time (device or Strava). Empty when the file or sync did not provide any. */
  laps: LapSplit[]
}

export type ResolveRun =
  | { ok: true; run: RunRecord }
  | { ok: false; error: 'no_run' | 'ambiguous'; message: string; candidates?: { activityId: string; startedAt: string; distanceM: number | null }[] }

/** Keep only well-formed laps from `raw_data.laps` (older activities have none). */
export function readStoredLaps(rawData: unknown): LapSplit[] {
  const laps = (rawData as { laps?: unknown } | null)?.laps
  if (!Array.isArray(laps)) return []
  return laps.filter(
    (l): l is LapSplit =>
      !!l &&
      typeof l.lapIndex === 'number' &&
      typeof l.startTimeS === 'number' &&
      typeof l.durationS === 'number' &&
      typeof l.distanceM === 'number'
  )
}

/**
 * Find the run the question is about. A real activity id wins, then a calendar day in the
 * athlete's time zone, else the most recent run. Several runs on one day is an error the
 * agent must resolve (it lists them), never a silent pick.
 */
export async function resolveRun(
  supabase: SupabaseClient<Database>,
  userId: string,
  input: { activityId?: string | null; date?: string | null },
  tz: string
): Promise<ResolveRun> {
  let query = supabase
    .from('activities')
    .select('id, started_at, distance_m, duration_s, avg_hr_bpm, raw_data')
    .eq('user_id', userId)
    .eq('sport_type', 'run')

  const activityId = input.activityId && UUID_RE.test(input.activityId) ? input.activityId : null
  const date = isIsoDate(input.date) ? input.date : null

  if (activityId) {
    query = query.eq('id', activityId)
  } else if (date) {
    const [startSec, endSec] = dayBoundsEpoch(date, tz)
    query = query
      .gte('started_at', new Date(startSec * 1000).toISOString())
      .lte('started_at', new Date(endSec * 1000 - 1).toISOString())
  }
  const { data } = await query.order('started_at', { ascending: false }).limit(date ? 10 : 1)
  const rows = data ?? []

  if (!rows.length) {
    return {
      ok: false,
      error: 'no_run',
      message: activityId
        ? 'No run with that id.'
        : date
          ? `No run found on ${date}.`
          : 'No runs found.',
    }
  }
  if (date && !activityId && rows.length > 1) {
    return {
      ok: false,
      error: 'ambiguous',
      message: `There are ${rows.length} runs on ${date}. Ask the athlete which one, or pass an activityId.`,
      candidates: rows.map((r) => ({ activityId: r.id, startedAt: r.started_at, distanceM: r.distance_m })),
    }
  }
  const r = rows[0]
  return {
    ok: true,
    run: {
      id: r.id,
      startedAt: r.started_at,
      localDate: localDateInTz(new Date(r.started_at), tz),
      distanceM: r.distance_m,
      durationS: r.duration_s,
      avgHrBpm: r.avg_hr_bpm,
      laps: readStoredLaps(r.raw_data),
    },
  }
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
