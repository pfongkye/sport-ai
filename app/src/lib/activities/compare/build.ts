import type { Units } from '@/types/database'
import type { Locale } from '@/lib/i18n/locales'
import { makeT } from '@/lib/i18n/translate'
import type { RunRecord } from '@/lib/ai/analyst/load'
import { maxOverWindow, meanOverWindow, timeAtDistance, valueAtTime, type RunSeries } from '@/lib/ai/analyst/series'
import { bestNonOverlapping, sampleEvery, type SegmentStats } from '@/lib/ai/analyst/segments'
import { compareLaps, compareSegments, type MeasuredRun } from '@/lib/ai/analyst/compare'
import type { AnalystTable, TableColumn, TableRow } from '@/lib/ai/analyst/table-block'
import {
  chartFor,
  fmtDistance,
  fmtPace,
  fmtSeconds,
  lapCompareTable,
  runName,
  segmentCompareTable,
  type FormatCtx,
} from '@/lib/ai/analyst/tables'
import {
  FASTEST_LENGTHS_M,
  type CompareCurves,
  type CompareFastest,
  type CompareNotCompared,
  type ComparePayload,
  type CompareRunInfo,
} from './types'

const DASH = '–'
const MILE_M = 1609.344
const FT_PER_M = 3.28084
/** Curves are sampled every STEP_M metres, coarser on long runs so a curve never has more than MAX_POINTS points. */
const CURVE_STEP_M = 50
const MAX_POINTS = 400
/** Smallest rise or fall counted as climb; smaller moves are GPS and barometer noise. */
const CLIMB_THRESHOLD_M = 3
/** A trailing split shorter than this is not shown (its pace would be noise). */
const MIN_PARTIAL_SPLIT_M = 100

export interface CompareInput {
  run: RunRecord
  /** null when the run has neither GPS nor a pace stream. */
  series: RunSeries | null
}

export interface CompareOptions {
  units: Units
  locale: Locale
}

const col = (key: string, label: string, align: TableColumn['align'] = 'right'): TableColumn => ({ key, label, align })

/** Sum of rises of at least `threshold` metres between a valley and the next peak (a zigzag filter: small moves are noise). */
export function climbM(altitude: { v: number }[], threshold = CLIMB_THRESHOLD_M): number | null {
  if (altitude.length < 2) return null
  let dir = 0
  let lo = altitude[0].v
  let hi = lo
  let ext = lo
  let valley = lo
  let gain = 0
  for (const { v } of altitude) {
    if (dir === 0) {
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
      if (v - lo >= threshold) {
        dir = 1
        valley = lo
        ext = v
      } else if (hi - v >= threshold) {
        dir = -1
        ext = v
      }
    } else if (dir === 1) {
      if (v > ext) ext = v
      else if (ext - v >= threshold) {
        gain += ext - valley
        dir = -1
        ext = v
      }
    } else if (v < ext) {
      ext = v
    } else if (v - ext >= threshold) {
      dir = 1
      valley = ext
      ext = v
    }
  }
  if (dir === 1) gain += ext - valley
  return gain
}

function paceOf(run: RunRecord): number | null {
  return run.distanceM && run.distanceM > 0 && run.durationS && run.durationS > 0 ? (run.durationS / run.distanceM) * 1000 : null
}

function perUnit(sPerKm: number, units: Units): number {
  return units === 'imperial' ? sPerKm * (MILE_M / 1000) : sPerKm
}

/** "+5 s" or "−3 s" per unit; "0 s" under half a second; a dash when either pace is unknown. */
function fmtPaceDelta(run: number | null, ref: number | null, ctx: FormatCtx): string {
  if (run == null || ref == null) return DASH
  const d = Math.round(perUnit(run, ctx.units) - perUnit(ref, ctx.units))
  if (d === 0) return '0 s'
  const unit = ctx.units === 'imperial' ? 'mi' : 'km'
  return `${d > 0 ? '+' : '−'}${Math.abs(d)} s /${unit}`
}

function fmtHrPair(avg: number | null, max: number | null): string {
  if (avg == null && max == null) return DASH
  return `${avg != null ? Math.round(avg) : DASH} / ${max != null ? Math.round(max) : DASH}`
}

function fmtClimb(m: number | null, units: Units): string {
  if (m == null) return DASH
  return units === 'imperial' ? `${Math.round(m * FT_PER_M)} ft` : `${Math.round(m)} m`
}

function labelsFor(runs: RunRecord[]): string[] {
  const dates = runs.map((r) => r.localDate)
  return runs.map((r) => (dates.filter((d) => d === r.localDate).length > 1 ? `${r.localDate} ${r.localTime}` : r.localDate))
}

function summaryTable(inputs: CompareInput[], labels: string[], ctx: FormatCtx): AnalystTable {
  const { t, units } = ctx
  const refPace = paceOf(inputs[0].run)
  const withTime = new Set(inputs.map((i) => i.run.localDate)).size < inputs.length
  const rows: TableRow[] = inputs.map(({ run, series }, i) => {
    const t0 = series?.dist[0].t ?? 0
    const t1 = series?.dist[series.dist.length - 1].t ?? 0
    const maxHr = series ? maxOverWindow(series.hr, t0, t1) : null
    const cadence = series ? meanOverWindow(series.cadence, t0, t1) : null
    return {
      kind: i === 0 ? 'work' : 'normal',
      cells: {
        index: String(i + 1),
        run: labels[i],
        distance: run.distanceM ? fmtDistance(run.distanceM, ctx) : DASH,
        time: run.durationS ? fmtSeconds(run.durationS, ctx.locale) : DASH,
        pace: fmtPace(paceOf(run), units),
        paceDelta: i === 0 ? DASH : fmtPaceDelta(paceOf(run), refPace, ctx),
        hr: fmtHrPair(run.avgHrBpm, maxHr),
        climb: fmtClimb(series ? climbM(series.altitude) : null, units),
        cadence: cadence != null ? String(Math.round(cadence)) : DASH,
      },
    }
  })
  const footnotes = [t('compare.note.summary', { run: runName(inputs[0].run, ctx, withTime) })]
  for (const i of inputs) {
    if (!i.series) footnotes.push(t('compare.note.noData', { run: runName(i.run, ctx, withTime) }))
  }
  return {
    version: 1,
    title: t('compare.title.summary'),
    columns: [
      col('index', t('analyst.col.index'), 'left'),
      col('run', t('analyst.col.run'), 'left'),
      col('distance', t('analyst.col.distance')),
      col('time', t('analyst.col.time')),
      col('pace', t('analyst.col.pace')),
      col('paceDelta', t('compare.col.paceDelta')),
      col('hr', t('analyst.col.hr')),
      col('climb', t('compare.col.gain')),
      col('cadence', t('compare.col.cadence')),
    ],
    rows,
    footnotes,
  }
}

/** Pace of every full km (or mile) of each run, one column per run, one curve per run. */
function splitsTable(measured: { run: RunRecord; label: string; series: RunSeries }[], ctx: FormatCtx): AnalystTable | null {
  if (measured.length < 2) return null
  const { t, units } = ctx
  const stepM = units === 'imperial' ? MILE_M : 1000
  const unitLabel = units === 'imperial' ? 'mi' : 'km'
  const perRun: SegmentStats[][] = measured.map((m) => sampleEvery(m.series, stepM, 0, m.series.totalM))
  const count = Math.max(...perRun.map((s) => s.length))
  if (count === 0) return null
  const keys = measured.map((_, i) => `r${i}`)
  const isShort = (s: SegmentStats | undefined) => !!s && s.distanceM < stepM - 1
  const rows: TableRow[] = []
  const categories: string[] = []
  for (let n = 0; n < count; n++) {
    const cells = perRun.map((segs) => segs[n])
    // A short last split is kept only when it is long enough to mean something.
    const usable = cells.map((c) => (c && (!isShort(c) || c.distanceM >= MIN_PARTIAL_SPLIT_M) ? c : undefined))
    if (usable.every((c) => !c)) continue
    const partial = usable.find((c) => isShort(c))
    const label = partial ? `${n + 1} (${fmtDistance(partial.distanceM, ctx)})` : String(n + 1)
    categories.push(String(n + 1))
    rows.push({
      kind: 'normal',
      cells: { index: label, ...Object.fromEntries(keys.map((k, i) => [k, fmtPace(usable[i]?.paceSPerKm ?? null, units)])) },
    })
  }
  if (rows.length === 0) return null
  const table: AnalystTable = {
    version: 1,
    title: t('compare.title.splits', { unit: unitLabel }),
    columns: [col('index', t(units === 'imperial' ? 'compare.col.splitMi' : 'compare.col.splitKm'), 'left'), ...measured.map((m, i) => col(keys[i], m.label))],
    rows,
    footnotes: [t('compare.note.splits', { unit: unitLabel })],
  }
  const valuesFor = (i: number) => categories.map((_, n) => {
    const s = perRun[i][n]
    return s && (!isShort(s) || s.distanceM >= MIN_PARTIAL_SPLIT_M) ? s.paceSPerKm : null
  })
  return chartFor(
    table,
    ctx,
    'line',
    categories,
    measured.map((m, i) => ({ key: keys[i], label: m.label, values: valuesFor(i) }))
  )
}

function fastestTables(measured: { run: RunRecord; series: RunSeries }[], ctx: FormatCtx): CompareFastest[] {
  if (measured.length < 2) return []
  const out: CompareFastest[] = []
  const shortest = Math.min(...measured.map((m) => m.series.totalM))
  for (const lengthM of FASTEST_LENGTHS_M) {
    if (shortest < lengthM) continue
    const runs: MeasuredRun<RunRecord>[] = measured.map((m) => ({
      run: m.run,
      segment: bestNonOverlapping(m.series, lengthM, 1).segments[0] ?? null,
      reason: 'no_distance_data',
    }))
    const cmp = compareSegments(runs)
    if (cmp.rows.length < 2) continue
    const sources = new Set(measured.map((m) => m.series.distanceSource))
    const note = [...sources].map((s) => (s === 'gps' ? ctx.t('analyst.note.gps') : ctx.t('analyst.note.pace'))).join(' ')
    out.push({ lengthM, table: segmentCompareTable(lengthM, cmp, ctx, note) })
  }
  return out
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits
  return Math.round(v * f) / f
}

/** Elapsed time at distance d, from the start of the recording. null beyond the run. */
function elapsedAt(series: RunSeries, d: number): number | null {
  const t = timeAtDistance(series, d)
  return t == null ? null : t - series.dist[0].t
}

function curvesFor(measured: { id: string; label: string; series: RunSeries }[], units: Units): CompareCurves | null {
  if (measured.length < 2) return null
  const longest = Math.max(...measured.map((m) => m.series.totalM))
  if (!(longest > 0)) return null
  // Coarser step on long runs, rounded to 10 m.
  const stepM = Math.max(CURVE_STEP_M, Math.ceil(longest / MAX_POINTS / 10) * 10)
  const windowM = Math.max(200, stepM * 2)
  const points = Math.floor(longest / stepM) + 1
  const ref = measured[0].series
  const imperial = units === 'imperial'
  const distances = Array.from({ length: points }, (_, i) => i * stepM)

  const pace = measured.map(() => [] as (number | null)[])
  const hr = measured.map(() => [] as (number | null)[])
  const altitude = measured.map(() => [] as (number | null)[])
  const gapS = measured.map(() => [] as (number | null)[])
  measured.forEach(({ series }, r) => {
    for (const d of distances) {
      if (d > series.totalM + 1e-6) {
        pace[r].push(null)
        hr[r].push(null)
        altitude[r].push(null)
        gapS[r].push(null)
        continue
      }
      const a = Math.max(0, d - windowM / 2)
      const b = Math.min(series.totalM, d + windowM / 2)
      const ta = timeAtDistance(series, a)
      const tb = timeAtDistance(series, b)
      const paceKm = ta != null && tb != null && b > a && tb > ta ? ((tb - ta) / (b - a)) * 1000 : null
      pace[r].push(paceKm == null ? null : round(imperial ? paceKm * (MILE_M / 1000) : paceKm, 1))
      const h = ta != null && tb != null ? meanOverWindow(series.hr, ta, tb) : null
      hr[r].push(h == null ? null : round(h, 0))
      const td = timeAtDistance(series, d)
      const alt = td != null ? valueAtTime(series.altitude, td) : null
      altitude[r].push(alt == null ? null : round(imperial ? alt * FT_PER_M : alt, 1))
      if (r === 0) {
        gapS[r].push(0)
      } else {
        const mine = elapsedAt(series, d)
        const theirs = elapsedAt(ref, d)
        gapS[r].push(mine != null && theirs != null ? round(mine - theirs, 1) : null)
      }
    }
  })
  return {
    version: 1,
    unit: imperial ? 'mi' : 'km',
    altitudeUnit: imperial ? 'ft' : 'm',
    stepM,
    distance: distances.map((d) => round(imperial ? d / MILE_M : d / 1000, 3)),
    runIds: measured.map((m) => m.id),
    keys: measured.map((_, i) => `s${i}`),
    labels: measured.map((m) => m.label),
    pace,
    hr,
    altitude,
    gapS,
    hasHr: hr.some((s) => s.some((v) => v != null)),
    hasAltitude: altitude.some((s) => s.some((v) => v != null)),
  }
}

/**
 * Everything the Compare screen shows, from the runs and their distance series. Pure and
 * deterministic: no model is called. `inputs[0]` is the reference (the run the athlete came from).
 * Runs without GPS and without a pace stream still appear in the summary and are listed in
 * `notCompared`; they are never dropped silently (AGENTS #102). The gap curve uses the first run
 * that has a track as its zero line.
 */
export function buildComparison(inputs: CompareInput[], opts: CompareOptions): ComparePayload {
  const t = makeT(opts.locale)
  const ctx: FormatCtx = { t, locale: opts.locale, units: opts.units }
  const labels = labelsFor(inputs.map((i) => i.run))
  const runs: CompareRunInfo[] = inputs.map(({ run }, i) => ({
    id: run.id,
    index: i,
    label: labels[i],
    date: run.localDate,
    time: run.localTime,
    name: run.name,
    distanceM: run.distanceM,
    durationS: run.durationS,
    isReference: i === 0,
  }))
  const withTime = new Set(inputs.map((i) => i.run.localDate)).size < inputs.length
  const notCompared: CompareNotCompared[] = inputs.flatMap((i, idx) =>
    i.series
      ? []
      : [{
          id: i.run.id,
          label: labels[idx],
          reason: 'no_distance_data' as const,
          message: t('compare.note.noData', { run: runName(i.run, ctx, withTime) }),
        }]
  )
  const measured = inputs.flatMap((i, idx) => (i.series ? [{ run: i.run, label: labels[idx], series: i.series }] : []))

  let laps: AnalystTable | null = null
  const lapCmp = compareLaps(inputs.map((i) => i.run))
  if (lapCmp.comparable) {
    const table = lapCompareTable(lapCmp, inputs.map((i) => i.run), ctx)
    // Column headers use the short labels, like the other tables.
    laps = { ...table, columns: table.columns.map((c, i) => (i === 0 ? c : { ...c, label: labels[i - 1] })) }
    if (laps.chart) laps = { ...laps, chart: { ...laps.chart, series: laps.chart.series.map((s, i) => ({ ...s, label: labels[i] })) } }
  }

  return {
    version: 1,
    runs,
    summary: summaryTable(inputs, labels, ctx),
    splits: splitsTable(measured, ctx),
    laps,
    fastest: fastestTables(measured, ctx),
    curves: curvesFor(measured.map((m) => ({ id: m.run.id, label: m.label, series: m.series })), opts.units),
    notCompared,
  }
}
