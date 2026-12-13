import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Units } from '@/types/database'
import type { Locale } from '@/lib/i18n/locales'
import { makeT } from '@/lib/i18n/translate'
import { isIsoDate } from '@/lib/plan/dates'
import { listRecentRuns, loadRunSeries, resolveRun, searchRuns as searchRunsSvc, type RunRecord } from '../analyst/load'
import { MAX_CANDIDATES, type RunQuery, type TimeOfDay } from '../analyst/search'
import { MAX_RANKED_LAPS, inPaceFilter, lapPaceSPerKm, parsePaceLimit, selectLaps, type LapOrder, type LapSortBy } from '../analyst/laps'
import { compareOnCourse } from '../analyst/course'
import { DISTANCE_EVENT_IDS, distanceMarginsM, durationMarginsS, eventDistanceKm } from '../analyst/search-margins'
import type { RunSeries } from '../analyst/series'
import { bestNonOverlapping, measureByDistance, measureByTime, sampleEvery, type SegmentStats } from '../analyst/segments'
import { detectIntervals } from '../analyst/intervals'
import {
  bestSegmentsTable,
  candidatesTable,
  fmtPace,
  courseCompareTable,
  lapCompareTable,
  referenceCompareTable,
  runName,
  segmentCompareTable,
  intervalsTable,
  lapsTable,
  segmentsTable,
  type FormatCtx,
  type RunLabel,
} from '../analyst/tables'
import type { AnalystTable } from '../analyst/table-block'
import {
  MAX_COMPARE_RUNS,
  MAX_REFERENCE_SEGMENTS,
  MIN_COMPARE_RUNS,
  compareLaps,
  compareSegments,
  compareToReferenceLaps,
  referenceSegments,
  type MeasuredRun,
} from '../analyst/compare'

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

/** What the model needs to refer to a run: its id and the same values the athlete sees in the list. */
function candidateFacts(r: RunRecord) {
  return {
    activityId: r.id,
    date: r.localDate,
    startTime: r.localTime,
    distanceM: r.distanceM,
    durationS: r.durationS,
    name: r.name,
    hasRecordedLaps: r.laps.length > 1,
  }
}

const TIMES_OF_DAY: TimeOfDay[] = ['morning', 'afternoon', 'evening', 'night']
const num = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null
const day = (v: unknown): string | null => (isIsoDate(v) ? v : null)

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
    if (!found.ok) return found.error === 'ambiguous' ? ambiguous(found.candidates, found.message) : found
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

  /** Several runs fit: the athlete must choose. The list is shown as a table; no tool may pick one. */
  function ambiguous(candidates: RunRecord[], message: string): Failure & { table: AnalystTable } {
    return {
      ok: false,
      error: 'ambiguous',
      message,
      candidates: candidates.map(candidateFacts),
      table: candidatesTable(t('analyst.title.candidates'), candidates, ctx, [t('analyst.note.choose')]),
    }
  }

  /** Runs whose segments were computed from their track (no recorded laps), and what the tool adjusted. */
  function computedNotes(ref: RunRecord, measured: RunRecord[], adjustments: string[]) {
    const computed = measured.filter((r) => r.laps.length < 2)
    return {
      lapsFrom: ref.id,
      computedFromTrack: computed.map((r) => r.id),
      ...(adjustments.length ? { adjustments } : {}),
    }
  }
  function withNotes(table: AnalystTable, ref: RunRecord, measured: RunRecord[], adjustments: string[]): AnalystTable {
    const notes = measured
      .filter((r) => r.laps.length < 2)
      .map((r) => {
        const same = r.localDate === ref.localDate
        return t('analyst.note.computedLaps', { run: runName(r, ctx, same), ref: runName(ref, ctx, same) })
      })
    return { ...table, footnotes: [...adjustments, ...notes, ...(table.footnotes ?? [])] }
  }

  const sourceNote = (series: RunSeries) => (series.distanceSource === 'gps' ? t('analyst.note.gps') : t('analyst.note.pace'))

  // ─── searchRuns ──────────────────────────────────────────────────────────
  const searchRuns = createTool({
    id: 'searchRuns',
    description:
      'Find the run the athlete describes and get its activityId for the other tools. ALWAYS use it when the athlete describes a run by distance ("my marathon", "my 10 km"), duration ("my 45 minute run"), name, date range, time of day or start time. Only skip it for "my last run" with no other description. Give every criterion the athlete mentioned. ' +
      'Result: ok=true with one run (check `approximate`: if true say the run is the closest fit, with its real distance), or error "ambiguous" with a list of runs (a table is shown to the athlete): STOP, tell the athlete to choose, and do not call any other tool for a run. Error "no_match" lists the closest runs: say nothing fits.',
    inputSchema: z.object({
      event: z
        .string()
        .nullable()
        .default(null)
        .describe(`A race distance the athlete named: ${DISTANCE_EVENT_IDS.join(', ')}. Use it instead of distanceKm for these. null otherwise.`),
      distanceKm: z
        .number()
        .nullable()
        .default(null)
        .describe('Any other distance the athlete named, in km (8 km, 12.5 km, 5 miles = 8.05). null if none or if event is set.'),
      durationMin: z.number().nullable().default(null).describe('Duration the athlete named, in minutes. null if none.'),
      text: z
        .string()
        .nullable()
        .default(null)
        .describe('A word of the activity name the athlete used (for example "marathon", "Paris"). Only when they said it. null otherwise.'),
      date: z.string().nullable().default(null).describe('One local day, YYYY-MM-DD. null if none.'),
      dateFrom: z.string().nullable().default(null).describe('Start of a local date range, YYYY-MM-DD ("in October", "last month"). null if none.'),
      dateTo: z.string().nullable().default(null).describe('End of a local date range, YYYY-MM-DD. null if none.'),
      timeOfDay: z.string().nullable().default(null).describe('"morning" (5-12h), "afternoon" (12-17h), "evening" (17-22h) or "night" (22-5h) of the local start time. null if none.'),
      startTime: z.string().nullable().default(null).describe('Local start time HH:mm, matched within 60 minutes. null if none.'),
    }),
    execute: async (input) => {
      const distanceKm = eventDistanceKm(input.event) ?? num(input.distanceKm, 0.1, 500)
      const durationMin = num(input.durationMin, 1, 2000)
      const query: RunQuery = {
        distanceM: distanceKm ? distanceKm * 1000 : null,
        durationS: durationMin ? durationMin * 60 : null,
        text: typeof input.text === 'string' && input.text.trim() ? input.text.trim().slice(0, 60) : null,
        date: day(input.date),
        dateFrom: day(input.dateFrom),
        dateTo: day(input.dateTo),
        timeOfDay: TIMES_OF_DAY.find((x) => x === input.timeOfDay) ?? null,
        startTime: typeof input.startTime === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(input.startTime) ? input.startTime : null,
      }
      const picked = await searchRunsSvc(supabase, userId, query, tz)
      // The margins applied, so the answer and the athlete can see exactly what "fits" meant.
      const searched = {
        ...(query.distanceM
          ? {
              distanceKm: +(query.distanceM / 1000).toFixed(3),
              matchWithinKm: +(distanceMarginsM(query.distanceM).match / 1000).toFixed(2),
              fitWithinKm: +(distanceMarginsM(query.distanceM).fit / 1000).toFixed(2),
            }
          : {}),
        ...(query.durationS
          ? {
              durationMin: +(query.durationS / 60).toFixed(1),
              matchWithinMin: +(durationMarginsS(query.durationS).match / 60).toFixed(1),
              fitWithinMin: +(durationMarginsS(query.durationS).fit / 60).toFixed(1),
            }
          : {}),
      }

      if (picked.kind === 'single') {
        const approximate = picked.match === 'approximate'
        return {
          ok: true,
          ...candidateFacts(picked.run),
          searched,
          approximate,
          ...(approximate
            ? {
                note: `Not an exact match: the closest fit to what was asked. Tell the athlete the run's real distance and date (${picked.run.localDate}).`,
              }
            : {}),
        }
      }
      if (picked.kind === 'ambiguous') {
        return {
          ...ambiguous(
            picked.candidates,
            `Several runs fit (latest first, at most ${MAX_CANDIDATES}). The list is shown to the athlete. Stop and ask which one; do not pick and do not call other tools.`
          ),
          searched,
        }
      }
      const none = {
        ok: false as const,
        error: 'no_match',
        searched,
        message: picked.nearest.length
          ? 'No run is within the usual margin of that description. The closest runs are listed to the athlete. Say that nothing fits and ask whether one of them is meant, or for another description.'
          : 'No run matches that description.',
      }
      return picked.nearest.length
        ? {
            ...none,
            nearest: picked.nearest.map(candidateFacts),
            table: candidatesTable(t('analyst.title.nearest'), picked.nearest, ctx, [t('analyst.note.nearest')]),
          }
        : none
    },
  })

  // ─── findRuns ────────────────────────────────────────────────────────────
  const findRuns = createTool({
    id: 'findRuns',
    description:
      'List the athlete\'s most recent runs (newest first) with their activityId, to compare or list runs. Not for finding one described run: use searchRuns. hasRecordedLaps tells whether the device or Strava laps were stored for that run.',
    inputSchema: z.object({
      limit: z.number().nullable().default(null).describe('How many runs, 1 to 15. null = 5.'),
    }),
    execute: async (input) => {
      const limit = clampInt(input.limit, 1, 15, 5)
      const runs = await listRecentRuns(supabase, userId, tz, limit)
      return runs.length
        ? { ok: true, runs: runs.map((r) => ({ ...candidateFacts(r), avgHrBpm: r.avgHrBpm })) }
        : { ok: false, error: 'no_run', message: 'No runs found.' }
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
      'The laps/splits the watch or Strava recorded for a run, as stored at import. Use it first for any lap, split or per-km question. The values are NOT recomputed. ' +
      'Without rankBy it returns every lap in lap order. For "the fastest / slowest lap(s)" or "my best splits" set rankBy ("fastest" or "slowest") and top: the selection is computed here, never rank laps yourself. ' +
      'The selected laps are shown in lap (chronological) order by default; set sortBy "pace" ONLY when the athlete asks for an order by speed ("from fastest to slowest", "slowest first", "sorted by pace"). ' +
      'For a pace condition ("laps under 5 min/km", "faster than 4:30", "slower than 6:00") set fasterThan / slowerThan: the filter is applied here, and only laps that pass are shown, even if fewer than top. Never pass top to approximate a pace condition. ' +
      'The result always says which lap was fastest and slowest (fastestLap, slowestLap) and how many laps passed the filter (matchingLaps). Lap numbers are 1..N in the order the laps were run; in a ranked table the first column is the rank by pace and the Lap column is the lap number. Returns a table the app shows to the athlete.',
    inputSchema: z.object({
      ...runSelector,
      rankBy: z.string().nullable().default(null).describe('"fastest" or "slowest" to rank the laps by pace; null to list all laps in order.'),
      top: z.number().nullable().default(null).describe(`How many ranked laps to show, 1 to ${MAX_RANKED_LAPS}. null = 3. Ignored without rankBy.`),
      sortBy: z.string().nullable().default(null).describe('"pace" only when the athlete asked for an order by speed (fastest first for rankBy fastest, slowest first for rankBy slowest). null or "lap" = lap order. Ignored without rankBy.'),
      fasterThan: z.string().nullable().default(null).describe('Keep only laps at this pace or faster, as the athlete said it: "5:00" or "5" (minutes per km, per mile if the athlete uses miles). "under 5 min/km" = "5:00". null if no pace condition.'),
      slowerThan: z.string().nullable().default(null).describe('Keep only laps at this pace or slower, same format. null if no pace condition.'),
    }),
    execute: async (input) => {
      const found = await resolveRun(supabase, userId, input, tz)
      if (!found.ok) return found.error === 'ambiguous' ? ambiguous(found.candidates, found.message) : found
      const { run } = found
      if (run.laps.length < 2) {
        return {
          ok: false,
          error: 'no_recorded_laps',
          message:
            run.laps.length === 1
              ? 'Only one lap (the whole run) was recorded, so there are no splits to show.'
              : 'No laps were stored for this run. Laps are saved when a file is uploaded or Strava is synced; runs imported before this feature have none, and re-importing the run stores them. Derived measurements are available through the other tools.',
          // This answers "list this run's laps" only. It is never a reason to refuse a comparison.
          forComparison:
            'To COMPARE this run with a run that has recorded laps, call compareRuns by "laps" with both activityIds: the laps come from the other run and this run is measured on the same stretches of its GPS track. Do not tell the athlete the comparison is impossible.',
        }
      }
      const perMile = context.units === 'imperial'
      const maxPace = parsePaceLimit(input.fasterThan, perMile)
      const minPace = parsePaceLimit(input.slowerThan, perMile)
      const badFilter = [
        input.fasterThan != null && maxPace == null ? `fasterThan "${input.fasterThan}"` : null,
        input.slowerThan != null && minPace == null ? `slowerThan "${input.slowerThan}"` : null,
      ].filter(Boolean)
      if (badFilter.length) {
        return { ok: false, error: 'invalid_pace', message: `Not a pace: ${badFilter.join(', ')}. Use minutes:seconds per ${perMile ? 'mile' : 'km'}, for example "5:00". Nothing was filtered.` }
      }
      if (maxPace != null && minPace != null && minPace > maxPace) {
        return { ok: false, error: 'invalid_pace', message: 'slowerThan is faster than fasterThan, so no lap can match. Nothing was filtered.' }
      }
      const filtered = maxPace != null || minPace != null
      // A pace condition makes the laps a selection: by default the fastest first, all that match.
      const order: LapOrder | null = input.rankBy === 'fastest' || input.rankBy === 'slowest' ? input.rankBy : filtered ? 'fastest' : null
      const sortBy: LapSortBy = input.sortBy === 'pace' ? 'pace' : 'lap'
      const top = order ? (filtered && input.top == null ? MAX_RANKED_LAPS : clampInt(input.top, 1, MAX_RANKED_LAPS, 3)) : run.laps.length
      const ranking = selectLaps(run.laps, order ?? 'fastest', top, sortBy, { maxPaceSPerKm: maxPace, minPaceSPerKm: minPace })
      if (filtered && ranking.ranked.length === 0) {
        return {
          ok: false,
          error: 'no_lap_matches',
          message: `No recorded lap of this run is ${maxPace != null ? `at ${fmtPace(maxPace, context.units)} or faster` : ''}${maxPace != null && minPace != null ? ' and ' : ''}${minPace != null ? `at ${fmtPace(minPace, context.units)} or slower` : ''}. Say so; do not show other laps instead.`,
          lapCount: run.laps.length,
        }
      }
      const fact = (l: (typeof run.laps)[number] | null) =>
        l && {
          lapIndex: l.lapIndex,
          distanceM: round(l.distanceM, 1),
          durationS: round(l.durationS, 1),
          paceSPerKm: round(lapPaceSPerKm(l), 1),
        }
      const table: AnalystTable = order
        ? lapsTable(ranking.shown, label(run), ctx, {
            order,
            excludedPartial: ranking.excludedPartial,
            sortBy,
            ranks: ranking.ranks,
            filter: filtered ? { maxPaceSPerKm: maxPace, minPaceSPerKm: minPace, outside: ranking.outsideFilter, requested: input.top == null ? null : clampInt(input.top, 1, MAX_RANKED_LAPS, 3) } : undefined,
          })
        : lapsTable(run.laps, label(run), ctx)
      return {
        ok: true,
        activityId: run.id,
        source: 'recorded_laps',
        lapCount: run.laps.length,
        shownLaps: (order ? ranking.shown : run.laps).map((l) => l.lapIndex),
        fastestLap: fact(ranking.fastest),
        slowestLap: fact(ranking.slowest),
        partialLapsLeftOut: ranking.excludedPartial,
        ...(filtered
          ? {
              paceFilter: { fasterThanSPerKm: maxPace && round(maxPace, 1), slowerThanSPerKm: minPace && round(minPace, 1) },
              matchingLaps: ranking.ranked.length,
              lapsOutsideFilter: ranking.outsideFilter,
            }
          : {}),
        ...(order
          ? {
              rankedBy: order,
              shownIn: sortBy === 'pace' ? 'pace_order' : 'lap_order',
              ranking: ranking.ranked.map((l, i) => ({ rank: i + 1, ...fact(l) })),
            }
          : {}),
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

  // ─── compareRuns ─────────────────────────────────────────────────────────
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const compareRuns = createTool({
    id: 'compareRuns',
    description:
      `Compare 2 to ${MAX_COMPARE_RUNS} runs. by="fastest_segment" (needs lengthM): the best stretch of exactly lengthM metres in each run, with the gap to the fastest run. ` +
      'by="laps": the recorded laps of ONE run (the reference) against the other runs. matchBy chooses how the other runs are measured: "gps" (default) finds the SAME STRETCH OF ROAD of each lap on the other run by GPS (start and end points, same direction, same path) and times it there, so it works when the runs started in different places; "distance" measures the other runs over the same distances from their own start (only when the athlete asks for that); "lap_number" compares lap 1 with lap 1, lap 2 with lap 2 when every run has recorded laps of the same length. ' +
      'Use lapNumbers and/or fasterThan / slowerThan to compare only some laps of the reference (for example the laps under 5:00 /km that were just shown, or laps 1, 3 and 5): the same selection rules as getRecordedLaps. ' +
      'The reference is the only run with laps, or referenceActivityId. Get activityIds first (from the question, searchRuns or findRuns). If the athlete did not say which runs, which laps or which length, call needsClarification instead of choosing. ' +
      'It refuses (no table) when the comparison would be a guess. Report the refusal as "could not compare" with its reason.',
    inputSchema: z.object({
      activityIds: z.array(z.string()).nullable().default(null).describe(`The runs to compare, ${MIN_COMPARE_RUNS} to ${MAX_COMPARE_RUNS} activityIds.`),
      by: z.string().describe('"fastest_segment" or "laps".'),
      lengthM: z.number().nullable().default(null).describe('Segment length in metres for fastest_segment, 20 to 5000. null for laps.'),
      referenceActivityId: z.string().nullable().default(null).describe('For by="laps": the run (one of activityIds) whose recorded laps are compared. null = the only run that has laps.'),
      matchBy: z.string().nullable().default(null).describe('For by="laps": "gps" (same stretch of road, default), "distance" (same distances from each start, only if the athlete asks) or "lap_number". null = gps, or lap_number when every run has laps of the same length and no lap selection is given.'),
      lapNumbers: z.array(z.number()).nullable().default(null).describe('For by="laps": only these lap numbers of the reference run (1..N in the order run). null = all, or the pace filter.'),
      fasterThan: z.string().nullable().default(null).describe('For by="laps": only reference laps at this pace or faster, as the athlete said it ("5:00"). null if none.'),
      slowerThan: z.string().nullable().default(null).describe('For by="laps": only reference laps at this pace or slower. null if none.'),
    }),
    execute: async (input) => {
      const ids = [...new Set((input.activityIds ?? []).map((x) => String(x).trim()))]
      if (ids.length < MIN_COMPARE_RUNS) {
        return { ok: false, error: 'need_two_runs', message: `A comparison needs ${MIN_COMPARE_RUNS} to ${MAX_COMPARE_RUNS} different runs. If the athlete did not say which, ask them with needsClarification.` }
      }
      if (ids.length > MAX_COMPARE_RUNS) {
        return { ok: false, error: 'too_many_runs', message: `At most ${MAX_COMPARE_RUNS} runs can be compared at once. Ask which ones to keep with needsClarification.` }
      }
      const bad = ids.filter((x) => !UUID.test(x))
      if (bad.length) return { ok: false, error: 'invalid_run_ids', message: 'These are not activityIds: ' + bad.join(', ') + '. Get real ids with searchRuns or findRuns.' }
      if (input.by !== 'fastest_segment' && input.by !== 'laps') {
        return { ok: false, error: 'invalid_comparison', message: 'by must be "fastest_segment" or "laps". If the athlete did not say what to compare, ask with needsClarification.' }
      }

      const loaded = await Promise.all(ids.map((id) => resolveRun(supabase, userId, { activityId: id }, tz)))
      const missing = ids.filter((_, i) => !loaded[i].ok)
      if (missing.length) return { ok: false, error: 'run_not_found', message: 'No run found for: ' + missing.join(', ') + '. Nothing was compared.' }
      const runs = loaded.flatMap((l) => (l.ok ? [l.run] : [])).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
      const factsOf = (r: RunRecord) => ({ activityId: r.id, date: r.localDate, startTime: r.localTime, distanceM: r.distanceM })

      if (input.by === 'laps') {
        let matchBy = input.matchBy === 'gps' || input.matchBy === 'distance' || input.matchBy === 'lap_number' ? input.matchBy : null
        if (input.matchBy != null && matchBy == null) {
          return { ok: false, error: 'invalid_match', message: 'matchBy must be "gps", "distance" or "lap_number". Nothing was compared.' }
        }
        const hasSelection = (input.lapNumbers?.length ?? 0) > 0 || input.fasterThan != null || input.slowerThan != null
        const withLaps = runs.filter((r) => r.laps.length >= 2)
        let askedRef = typeof input.referenceActivityId === 'string' ? input.referenceActivityId.trim() : ''
        let reference: RunRecord | null = null
        // What the tool changed from the call, in the athlete's terms. A run without recorded laps is
        // never a reason to refuse: its segments are computed from its own track (rules below).
        const adjustments: string[] = []

        if (askedRef) {
          const asked = runs.find((r) => r.id === askedRef) ?? null
          if (!asked) return { ok: false, error: 'reference_not_in_runs', message: 'referenceActivityId must be one of the compared runs. Nothing was compared.' }
          if (asked.laps.length < 2 && withLaps.length === 1) {
            // "Compare with Sunday's laps" when Sunday has none: the laps come from the run that has them.
            adjustments.push(
              t('analyst.note.refSwapped', {
                run: runName(asked, ctx, asked.localDate === withLaps[0].localDate),
                ref: runName(withLaps[0], ctx, asked.localDate === withLaps[0].localDate),
              })
            )
            askedRef = withLaps[0].id
          } else if (asked.laps.length < 2) {
            return {
              ok: false,
              error: 'reference_has_no_laps',
              message: `${runName(asked, ctx, true)} has no recorded laps${withLaps.length === 0 ? ' and neither has any other run' : ''}. ${withLaps.length > 1 ? 'Ask which run with recorded laps provides the laps (needsClarification), then call again with that referenceActivityId.' : 'Ask the athlete which segment length to compare, for example every 1 km (needsClarification), then use getSplitsEvery or fastest_segment.'} Nothing was compared.`,
            }
          }
          reference = runs.find((r) => r.id === askedRef)!
        }
        if (matchBy === 'lap_number' && withLaps.length < runs.length && withLaps.length >= 1) {
          // Lap 1 against lap 1 is impossible without recorded laps on every run: find the same stretches instead.
          matchBy = 'gps'
          adjustments.push(t('analyst.note.lapNumberToGps'))
        }
        if (reference) {
          // reference chosen above
        } else if (withLaps.length === runs.length && (matchBy === 'lap_number' || (matchBy == null && !hasSelection))) {
          const cmp = compareLaps(runs)
          if (cmp.comparable) {
            return {
              ok: true,
              by: 'laps',
              mode: 'lap_by_lap',
              lapLengthM: round(cmp.lapLengthM, 0),
              runs: runs.map((r, i) => ({ ...factsOf(r), bestLap: cmp.bestLap[i] && { lapIndex: cmp.bestLap[i]!.lapIndex, paceSPerKm: round(cmp.bestLap[i]!.paceSPerKm, 1) } })),
              table: lapCompareTable(cmp, runs, ctx),
            }
          }
          return {
            ok: false,
            error: 'laps_not_comparable',
            message: `The recorded laps are not the same length, so they cannot be compared lap by lap${cmp.reason === 'lap_length_differs' ? ': ' + cmp.lapLengths.map((l) => `${runName(l.run, ctx, true)} has laps of ${Math.round(l.lapLengthM)} m`).join('; ') : ''}. To use the recorded laps of ONE run as the segments, call again with referenceActivityId set to that run: if the athlete did not say which, ask with needsClarification. Nothing was compared.`,
          }
        } else if (withLaps.length === runs.length) {
          return {
            ok: false,
            error: 'reference_needed',
            message: `Every run has recorded laps. Ask the athlete which run's laps to compare (needsClarification), then call again with referenceActivityId. Nothing was compared.`,
            runsWithLaps: withLaps.map(factsOf),
          }
        } else if (matchBy === 'lap_number') {
          return { ok: false, error: 'laps_missing', message: 'Comparing lap number with lap number needs recorded laps on every run. Nothing was compared.' }
        } else if (withLaps.length === 1) {
          reference = withLaps[0]
        } else if (withLaps.length === 0) {
          return {
            ok: false,
            error: 'laps_missing',
            message: 'None of these runs has recorded laps, so there are no laps to reuse. Ask the athlete which segment length to compare, for example every 1 km or the fastest 400 m (needsClarification), then compare with by "fastest_segment" or measure each run with getSplitsEvery. Nothing was compared.',
          }
        } else {
          return {
            ok: false,
            error: 'reference_needed',
            message: `Only some of these runs have recorded laps (${withLaps.map((r) => runName(r, ctx, true)).join('; ')}). Ask the athlete which run's laps are the segments (needsClarification), then call again with referenceActivityId. Nothing was compared.`,
            runsWithLaps: withLaps.map(factsOf),
          }
        }

        const refRun: RunRecord = reference
        const segments = referenceSegments(refRun.laps)
        if (segments.length === 0) {
          return { ok: false, error: 'reference_has_no_laps', message: `The recorded laps of ${runName(refRun, ctx, true)} have no usable time and distance. Nothing was compared.` }
        }

        // Which reference laps: lap numbers and/or a pace filter, the same rules as getRecordedLaps.
        const perMile = context.units === 'imperial'
        const maxPace = parsePaceLimit(input.fasterThan, perMile)
        const minPace = parsePaceLimit(input.slowerThan, perMile)
        if ((input.fasterThan != null && maxPace == null) || (input.slowerThan != null && minPace == null)) {
          return { ok: false, error: 'invalid_pace', message: `Not a pace: ${[input.fasterThan, input.slowerThan].filter((x) => x != null).join(', ')}. Use minutes:seconds, for example "5:00". Nothing was compared.` }
        }
        const lapCount = refRun.laps.length
        const asked = (input.lapNumbers ?? []).filter((n) => Number.isFinite(n)).map((n) => Math.trunc(n))
        const unknown = asked.filter((n) => n < 1 || n > lapCount)
        if (unknown.length) {
          return { ok: false, error: 'unknown_laps', message: `${runName(refRun, ctx, true)} has laps 1 to ${lapCount}; there is no lap ${unknown.join(', ')}. Nothing was compared.` }
        }
        const selected = refRun.laps
          .filter((l) => (asked.length ? asked.includes(l.lapIndex) : true))
          .filter((l) => l.distanceM > 0 && l.durationS > 0)
          .filter((l) => inPaceFilter(l, { maxPaceSPerKm: maxPace, minPaceSPerKm: minPace }))
          .map((l) => l.lapIndex)
        if (selected.length === 0) {
          return { ok: false, error: 'no_lap_matches', message: `No recorded lap of ${runName(refRun, ctx, true)} matches the lap selection. Say so; do not compare other laps instead. Nothing was compared.` }
        }
        if (selected.length > MAX_REFERENCE_SEGMENTS) {
          return { ok: false, error: 'too_many_segments', message: `${runName(refRun, ctx, true)} has ${selected.length} selected laps, more than the ${MAX_REFERENCE_SEGMENTS} that can be compared at once. Ask the athlete which part to compare (needsClarification). Nothing was compared.` }
        }
        const subset = selected.length < segments.length
        const refSeries = await loadRunSeries(supabase, userId, refRun.id)
        const measuredRuns = await Promise.all(
          runs.filter((r) => r.id !== refRun.id).map(async (run) => ({ run, series: await loadRunSeries(supabase, userId, run.id) }))
        )

        if (matchBy !== 'distance') {
          if (!refSeries?.track) {
            return {
              ok: false,
              error: 'reference_has_no_gps',
              message: `${runName(refRun, ctx, true)} has no GPS track, so its laps cannot be located on the other runs. Comparing over the same distances from each start is possible only if the athlete asks for it (ask with needsClarification). Nothing was compared.`,
            }
          }
          const course = compareOnCourse({ run: refRun, series: refSeries, laps: refRun.laps }, measuredRuns, selected)
          if (course.others.length === 0) {
            return { ok: false, error: 'not_enough_comparable_runs', message: `None of the other runs has a GPS track, so the same stretches cannot be found: ${course.notCompared.map((n) => runName(n.run, ctx, true)).join('; ')}. Nothing was compared.` }
          }
          const found = course.others.some((o) => o.locations.some((l) => l.ok && l.passes.length > 0))
          if (!found) {
            return {
              ok: false,
              error: 'no_stretch_found',
              message: `The other runs did not run any of these stretches (same start and end points, same direction, same path). Say so. Comparing over the same distances from each start is possible only if the athlete asks for it. Nothing was compared.`,
            }
          }
          return {
            ok: true,
            by: 'laps',
            mode: 'same_stretch_gps',
            referenceActivityId: refRun.id,
            reference: factsOf(refRun),
            comparedLaps: selected,
            laps: course.laps.map((lap) => ({
              lapIndex: lap.lapIndex,
              referenceTimeS: round(lap.durationS, 1),
              referencePaceSPerKm: round(lapPaceSPerKm(lap), 1),
              others: course.others.map((o) => {
                const l = o.locations.find((x) => x.lapIndex === lap.lapIndex)
                return {
                  activityId: o.run.id,
                  ...(l && !l.ok ? { notLocated: l.reason } : {}),
                  passes: l && l.ok ? l.passes.map((p) => ({ timeS: round(p.durationS, 1), paceSPerKm: round(p.paceSPerKm, 1), gapS: round(p.durationS - lap.durationS, 1) })) : [],
                }
              }),
            })),
            notCompared: course.notCompared.map((n) => ({ ...factsOf(n.run), reason: n.reason })),
            ...computedNotes(refRun, course.others.map((o) => o.run), adjustments),
            table: withNotes(courseCompareTable(course, ctx), refRun, course.others.map((o) => o.run), adjustments),
          }
        }

        const cmp = compareToReferenceLaps(refRun, refRun.laps, measuredRuns, subset ? selected : null)
        if (cmp.others.length === 0) {
          return { ok: false, error: 'not_enough_comparable_runs', message: `None of the other runs has a GPS track or pace stream, so they cannot be measured over the same distances: ${cmp.notCompared.map((n) => runName(n.run, ctx, true)).join('; ')}. Nothing was compared.` }
        }
        if (cmp.others.every((o) => o.measures.every((m) => m == null))) {
          return { ok: false, error: 'no_segment_covered', message: `The other runs are shorter than the first recorded lap of ${runName(refRun, ctx, true)}. Nothing was compared.` }
        }
        return {
          ok: true,
          by: 'laps',
          mode: 'same_distance_from_start',
          referenceActivityId: refRun.id,
          comparedLaps: selected,
          reference: factsOf(refRun),
          segmentCount: cmp.segments.length,
          segments: cmp.segments.map((seg, i) => ({
            lapIndex: seg.lapIndex,
            startM: round(seg.startM, 0),
            endM: round(seg.endM, 0),
            referenceTimeS: round(seg.durationS, 1),
            referencePaceSPerKm: round(seg.paceSPerKm, 1),
            others: cmp.others.map((o) => {
              const m = o.measures[i]
              return m
                ? { activityId: o.run.id, timeS: round(m.durationS, 1), paceSPerKm: round(m.paceSPerKm, 1), gapS: round(m.durationS - seg.durationS, 1) }
                : { activityId: o.run.id, timeS: null, paceSPerKm: null, gapS: null }
            }),
          })),
          notCompared: cmp.notCompared.map((n) => ({ ...factsOf(n.run), reason: n.reason })),
          ...computedNotes(refRun, cmp.others.map((o) => o.run), adjustments),
          table: withNotes(referenceCompareTable(cmp, ctx), refRun, cmp.others.map((o) => o.run), adjustments),
        }
      }

      const lengthM = num(input.lengthM, 20, 5000)
      if (!lengthM) {
        return { ok: false, error: 'length_required', message: 'Comparing the fastest segment needs a length between 20 and 5000 m. If the athlete did not give one, ask with needsClarification; do not pick one.' }
      }
      const measured: MeasuredRun<RunRecord>[] = []
      const sources = new Set<string>()
      for (const run of runs) {
        const series = await loadRunSeries(supabase, userId, run.id)
        if (series) sources.add(series.distanceSource)
        if (!series) {
          measured.push({ run, segment: null, reason: 'no_distance_data' })
        } else if (series.totalM < lengthM) {
          measured.push({ run, segment: null, reason: 'too_short' })
        } else {
          measured.push({ run, segment: bestNonOverlapping(series, lengthM, 1).segments[0] ?? null, reason: 'no_distance_data' })
        }
      }
      const cmp = compareSegments(measured)
      if (cmp.rows.length < MIN_COMPARE_RUNS) {
        return {
          ok: false,
          error: 'not_enough_comparable_runs',
          message: `Only ${cmp.rows.length} run(s) can be measured over ${lengthM} m. Not compared. ${cmp.notCompared.map((n) => `${runName(n.run, ctx, true)}: ${n.reason === 'too_short' ? 'shorter than ' + lengthM + ' m' : 'no GPS or pace data'}`).join('; ')}.`,
        }
      }
      const table = segmentCompareTable(lengthM, cmp, ctx, [...sources].map((x) => (x === 'gps' ? t('analyst.note.gps') : t('analyst.note.pace'))).join(' '))
      return {
        ok: true,
        by: 'fastest_segment',
        lengthM,
        fastestRun: cmp.best ? cmp.best.id : null,
        results: cmp.rows.map((r) => ({ ...factsOf(r.run), durationS: round(r.segment.durationS, 1), paceSPerKm: round(r.segment.paceSPerKm, 1), gapToBestS: round(r.gapS, 1) })),
        notCompared: cmp.notCompared.map((n) => ({ ...factsOf(n.run), reason: n.reason })),
        table,
      }
    },
  })

  // ─── needsClarification ──────────────────────────────────────────────────
  const needsClarification = createTool({
    id: 'needsClarification',
    description:
      'Use when the request can be read in more than one way that would change the numbers (which runs, which length, laps or fixed lengths, which lap), or a needed detail is missing. You cannot ask the athlete yourself: this stops the analysis and the coach asks them. Never pick the likeliest reading instead. Give 2 to 4 short options when you can.',
    inputSchema: z.object({
      question: z.string().describe('The one question to ask the athlete, in their language.'),
      options: z.array(z.string()).nullable().default(null).describe('2 to 4 short answers the athlete can pick from. null if open.'),
    }),
    execute: async (input) => ({
      ok: false,
      error: 'needs_clarification',
      question: String(input.question ?? '').trim().slice(0, 300),
      options: (input.options ?? []).map((o) => String(o).trim().slice(0, 120)).filter(Boolean).slice(0, 4),
      message: 'Stopped. The athlete is asked this question; do not answer it yourself.',
    }),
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
    searchRuns,
    findRuns,
    getRunOverview,
    getRecordedLaps,
    getBestSegments,
    measureSegments,
    getSplitsEvery,
    compareRuns,
    needsClarification,
    detectIntervals: detectIntervalSession,
  }
}
