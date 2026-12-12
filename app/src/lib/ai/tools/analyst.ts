import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Units } from '@/types/database'
import type { Locale } from '@/lib/i18n/locales'
import { makeT } from '@/lib/i18n/translate'
import { localDateInTz } from '@/lib/plan/dates'
import { loadRunSeries, resolveRun, type RunRecord } from '../analyst/load'
import type { RunSeries } from '../analyst/series'
import { bestNonOverlapping, measureByDistance, measureByTime, sampleEvery, type SegmentStats } from '../analyst/segments'
import { detectIntervals } from '../analyst/intervals'
import {
  bestSegmentsTable,
  intervalsTable,
  lapsTable,
  segmentsTable,
  type FormatCtx,
  type RunLabel,
} from '../analyst/tables'
import type { AnalystTable } from '../analyst/table-block'

export interface AnalystToolContext {
  locale: Locale
  units: Units
  timeZone: string
}

const MAX_ROWS = 120

// Every field is nullable-with-default, never `.optional()`, and there are no refinements:
// OpenAI strict function calling marks `.optional()` fields as required and a failed
// validation ends the turn silently. Values are validated and clamped in execute()
// (same rule as the coach tools, see AGENTS.md).
const runSelector = {
  activityId: z
    .string()
    .nullable()
    .default(null)
    .describe('Activity UUID from a previous tool result. null to use the date, or the most recent run.'),
  date: z
    .string()
    .nullable()
    .default(null)
    .describe('Local calendar day of the run as YYYY-MM-DD. null when activityId is set or for the most recent run.'),
}

type Failure = { ok: false; error: string; message: string; candidates?: unknown }

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback
  return Math.min(Math.max(n, min), max)
}

const round = (v: number | null, digits = 1) => (v == null ? null : +v.toFixed(digits))

/** Compact numbers the model may quote; the table carries the same values pre-formatted. */
function segmentFacts(s: SegmentStats) {
  return {
    startS: round(s.startS),
    startM: round(s.startM, 0),
    distanceM: round(s.distanceM, 1),
    durationS: round(s.durationS, 1),
    paceSPerKm: round(s.paceSPerKm, 1),
    avgHrBpm: round(s.avgHrBpm, 0),
    maxHrBpm: round(s.maxHrBpm, 0),
  }
}

export function buildAnalystTools(
  supabase: SupabaseClient<Database>,
  userId: string,
  context: AnalystToolContext
) {
  const t = makeT(context.locale)
  const ctx: FormatCtx = { t, locale: context.locale, units: context.units }
  const tz = context.timeZone

  const label = (run: RunRecord): RunLabel => ({ date: run.localDate, distanceM: run.distanceM })

  /** Resolve the run and its distance series, or a failure the model can explain to the athlete. */
  async function open(input: {
    activityId?: string | null
    date?: string | null
  }): Promise<{ ok: true; run: RunRecord; series: RunSeries } | Failure> {
    const found = await resolveRun(supabase, userId, input, tz)
    if (!found.ok) return found
    const series = await loadRunSeries(supabase, userId, found.run.id)
    if (!series) {
      return {
        ok: false,
        error: 'no_distance_data',
        message:
          'This run has no GPS track and no pace stream, so distances cannot be measured. Only its summary values are available.',
      }
    }
    return { ok: true, run: found.run, series }
  }

  const sourceNote = (series: RunSeries) => (series.distanceSource === 'gps' ? t('analyst.note.gps') : t('analyst.note.pace'))

  // ─── findRuns ────────────────────────────────────────────────────────────
  const findRuns = createTool({
    id: 'findRuns',
    description:
      'List the athlete\'s recent runs (newest first) with the activityId to use in the other tools. Use it to resolve "the run with X", to list several runs, or when a date matches more than one run. hasRecordedLaps tells whether the device or Strava laps were stored for that run.',
    inputSchema: z.object({
      limit: z.number().nullable().default(null).describe('How many runs, 1 to 15. null = 5.'),
    }),
    execute: async (input) => {
      const limit = clampInt(input.limit, 1, 15, 5)
      const { data } = await supabase
        .from('activities')
        .select('id, started_at, distance_m, duration_s, avg_hr_bpm, raw_data')
        .eq('user_id', userId)
        .eq('sport_type', 'run')
        .order('started_at', { ascending: false })
        .limit(limit)
      const runs = (data ?? []).map((r) => {
        const laps = (r.raw_data as { laps?: unknown[] } | null)?.laps
        return {
          activityId: r.id,
          date: localDateInTz(new Date(r.started_at), tz),
          distanceM: r.distance_m,
          durationS: r.duration_s,
          avgHrBpm: r.avg_hr_bpm,
          hasRecordedLaps: Array.isArray(laps) && laps.length > 1,
        }
      })
      return runs.length ? { ok: true, runs } : { ok: false, error: 'no_run', message: 'No runs found.' }
    },
  })

  // ─── getRunOverview ──────────────────────────────────────────────────────
  const getRunOverview = createTool({
    id: 'getRunOverview',
    description:
      'Check what data a run has BEFORE analysing it: where distance comes from (GPS or pace), recording gaps, sampling interval, which sensors exist, how the derived distance compares with the distance the device reported, and whether laps were recorded. Call it first for any run you have not looked at yet.',
    inputSchema: z.object({ ...runSelector }),
    execute: async (input) => {
      const o = await open(input)
      if (!o.ok) return o
      const { run, series } = o
      const gaps = series.dist.slice(1).map((p, i) => p.t - series.dist[i].t)
      const sorted = [...gaps].sort((a, b) => a - b)
      const medianInterval = sorted.length ? sorted[sorted.length >> 1] : null
      const reported = run.distanceM
      return {
        ok: true,
        activityId: run.id,
        date: run.localDate,
        reportedDistanceM: reported,
        measuredDistanceM: round(series.totalM, 0),
        distanceDifferencePct: reported && reported > 0 ? round(((series.totalM - reported) / reported) * 100, 1) : null,
        distanceSource: series.distanceSource,
        durationS: round(series.durationS, 0),
        medianSampleIntervalS: medianInterval,
        longestGapS: sorted.length ? sorted[sorted.length - 1] : null,
        hasHeartRate: series.hr.length > 0,
        hasAltitude: series.altitude.length > 0,
        hasCadence: series.cadence.length > 0,
        recordedLapCount: run.laps.length,
        recordedLapsUsable: run.laps.length > 1,
        guidance:
          'recordedLapsUsable=true: use getRecordedLaps for lap/split questions instead of recomputing. A difference above 3% between measured and reported distance, a long gap, or a sample interval above 5 s limits how precisely short segments can be measured: tell the athlete.',
      }
    },
  })

  // ─── getRecordedLaps ─────────────────────────────────────────────────────
  const getRecordedLaps = createTool({
    id: 'getRecordedLaps',
    description:
      'The laps/splits the watch or Strava recorded for a run, as stored at import. Use it first for any lap, split or per-km question. The values are NOT recomputed. Returns a table the app shows to the athlete.',
    inputSchema: z.object({ ...runSelector }),
    execute: async (input) => {
      const found = await resolveRun(supabase, userId, input, tz)
      if (!found.ok) return found
      const { run } = found
      if (run.laps.length < 2) {
        return {
          ok: false,
          error: 'no_recorded_laps',
          message:
            run.laps.length === 1
              ? 'Only one lap (the whole run) was recorded, so there are no splits to show.'
              : 'No laps were stored for this run. Laps are saved when a file is uploaded or Strava is synced; runs imported before this feature have none, and re-importing the run stores them. Derived measurements are available through the other tools.',
        }
      }
      const table: AnalystTable = lapsTable(run.laps, label(run), ctx)
      return {
        ok: true,
        activityId: run.id,
        source: 'recorded_laps',
        lapCount: run.laps.length,
        table,
      }
    },
  })

  // ─── getBestSegments ─────────────────────────────────────────────────────
  const getBestSegments = createTool({
    id: 'getBestSegments',
    description:
      'The N fastest segments of exactly lengthM metres in a run, that do not overlap each other, in the order they were run. Use for "my 4 fastest 100 m" or "best 3 x 400 m". The distance is exact; time is interpolated from the GPS track. Returns a table the app shows to the athlete. If the athlete describes a workout structure (reps with rests), use detectIntervals instead.',
    inputSchema: z.object({
      ...runSelector,
      lengthM: z.number().describe('Segment length in metres, 20 to 5000.'),
      count: z.number().nullable().default(null).describe('How many segments, 1 to 20. null = 1.'),
    }),
    execute: async (input) => {
      const lengthM = clampInt(input.lengthM, 20, 5000, 100)
      const count = clampInt(input.count, 1, 20, 1)
      const o = await open(input)
      if (!o.ok) return o
      const { run, series } = o
      if (series.totalM < lengthM) {
        return { ok: false, error: 'run_too_short', message: `The run covers ${Math.round(series.totalM)} m, less than ${lengthM} m.` }
      }
      const best = bestNonOverlapping(series, lengthM, count)
      if (!best.segments.length) return { ok: false, error: 'no_segment', message: 'No valid segment found.' }
      const table = bestSegmentsTable(lengthM, count, best.segments, label(run), ctx, sourceNote(series))
      return {
        ok: true,
        activityId: run.id,
        source: series.distanceSource === 'gps' ? 'derived_from_gps' : 'derived_from_pace',
        requested: count,
        found: best.segments.length,
        segments: best.segments.map(segmentFacts),
        table,
      }
    },
  })

  // ─── measureSegments ─────────────────────────────────────────────────────
  const measureSegments = createTool({
    id: 'measureSegments',
    description:
      'Measure explicit stretches of a run: time, pace, heart rate, elevation change. Ranges are either distances from the start (unit "m") or times from the start (unit "s"). Use it to check a specific part ("from 2 km to 3 km", "minutes 10 to 15") or to measure the rest between reps. Up to 30 ranges. Returns a table the app shows to the athlete.',
    inputSchema: z.object({
      ...runSelector,
      unit: z.string().describe('"m" for distances in metres from the start, "s" for seconds from the start.'),
      ranges: z
        .array(z.object({ start: z.number(), end: z.number() }))
        .describe('Stretches to measure, start < end, in the chosen unit.'),
    }),
    execute: async (input) => {
      const byTime = input.unit === 's'
      const ranges = (input.ranges ?? []).slice(0, 30)
      if (!ranges.length) return { ok: false, error: 'no_ranges', message: 'No ranges given.' }
      const o = await open(input)
      if (!o.ok) return o
      const { run, series } = o
      const segments: SegmentStats[] = []
      const skipped: { start: number; end: number }[] = []
      for (const r of ranges) {
        const m = byTime ? measureByTime(series, r.start, r.end) : measureByDistance(series, r.start, r.end)
        if (m) segments.push(m)
        else skipped.push(r)
      }
      if (!segments.length) {
        return {
          ok: false,
          error: 'out_of_range',
          message: `No range fits the recording (${Math.round(series.totalM)} m, ${Math.round(series.durationS)} s).`,
        }
      }
      const table = segmentsTable(t('analyst.title.segments'), segments, label(run), ctx, [sourceNote(series)])
      return {
        ok: true,
        activityId: run.id,
        segments: segments.map(segmentFacts),
        skippedOutOfRange: skipped,
        table,
      }
    },
  })

  // ─── getSplitsEvery ──────────────────────────────────────────────────────
  const getSplitsEvery = createTool({
    id: 'getSplitsEvery',
    description:
      'Break a run (or part of it) into consecutive segments of stepM metres and give time, pace, heart rate and elevation change for each. Use it to "dissect" a run, e.g. every 100 m. At most 120 rows: use fromM/toM to look at a part of a long run. Returns a table the app shows to the athlete. For per-km splits prefer getRecordedLaps when laps exist.',
    inputSchema: z.object({
      ...runSelector,
      stepM: z.number().describe('Segment length in metres, 20 to 5000.'),
      fromM: z.number().nullable().default(null).describe('Start distance in metres. null = start of the run.'),
      toM: z.number().nullable().default(null).describe('End distance in metres. null = end of the run.'),
    }),
    execute: async (input) => {
      const stepM = clampInt(input.stepM, 20, 5000, 100)
      const o = await open(input)
      if (!o.ok) return o
      const { run, series } = o
      const fromM = typeof input.fromM === 'number' ? Math.max(input.fromM, 0) : 0
      const toM = typeof input.toM === 'number' ? Math.min(input.toM, series.totalM) : series.totalM
      if (toM <= fromM) return { ok: false, error: 'out_of_range', message: 'toM must be greater than fromM and inside the run.' }
      const rowCount = Math.ceil((toM - fromM) / stepM)
      if (rowCount > MAX_ROWS) {
        return {
          ok: false,
          error: 'too_many_rows',
          message: `That would be ${rowCount} rows (maximum ${MAX_ROWS}). Use a larger stepM or a narrower fromM/toM.`,
        }
      }
      const segments = sampleEvery(series, stepM, fromM, toM)
      const table = segmentsTable(t('analyst.title.splits', { step: stepM }), segments, label(run), ctx, [
        sourceNote(series),
        t('analyst.note.shortSegments'),
      ])
      return { ok: true, activityId: run.id, rowCount: segments.length, segments: segments.map(segmentFacts), table }
    },
  })

  // ─── detectIntervals ─────────────────────────────────────────────────────
  const detectIntervalSession = createTool({
    id: 'detectIntervals',
    description:
      'Find the structure of an interval session from the speed profile: each hard rep, the rest after it, and the sets (for example 2 sets of 4 reps). Gives one row per rep and per rest, in order. Pass repLengthM when the athlete states a rep length (for example 100): each rep is then cut to exactly that length. Returns a table the app shows to the athlete. If it finds no structure, say so and use getBestSegments if the athlete wants the fastest segments instead.',
    inputSchema: z.object({
      ...runSelector,
      repLengthM: z.number().nullable().default(null).describe('Rep length in metres when the athlete states it, else null.'),
    }),
    execute: async (input) => {
      const o = await open(input)
      if (!o.ok) return o
      const { run, series } = o
      const target = typeof input.repLengthM === 'number' && input.repLengthM >= 20 && input.repLengthM <= 5000 ? Math.round(input.repLengthM) : null
      const detection = detectIntervals(series, target ?? undefined)
      if (!detection.detected) {
        return {
          ok: false,
          error: 'no_interval_structure',
          reason: detection.reason,
          message:
            'No interval structure was found in the speed profile (not enough contrast between hard efforts and recoveries, or fewer than 2 efforts).',
        }
      }
      const table = intervalsTable(detection, target, label(run), ctx, sourceNote(series))
      return {
        ok: true,
        activityId: run.id,
        source: series.distanceSource === 'gps' ? 'derived_from_gps' : 'derived_from_pace',
        setCount: detection.setCount,
        repsPerSet: detection.repsPerSet,
        reps: detection.reps.map((r) => ({
          set: r.set,
          rep: r.rep,
          exactLength: r.exactLength,
          ...segmentFacts(r.stats),
          restAfterS: r.restAfter ? round(r.restAfter.durationS, 1) : null,
        })),
        table,
      }
    },
  })

  return {
    findRuns,
    getRunOverview,
    getRecordedLaps,
    getBestSegments,
    measureSegments,
    getSplitsEvery,
    detectIntervals: detectIntervalSession,
  }
}
