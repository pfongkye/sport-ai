import type { LapSplit } from '@/types/activity'
import type { Units } from '@/types/database'
import type { Locale } from '@/lib/i18n/locales'
import type { TFunction } from '@/lib/i18n/translate'
import { formatNumber } from '@/lib/utils'
import type { AnalystChart, AnalystTable, TableColumn, TableRow } from './table-block'
import type { SegmentStats } from './segments'
import type { IntervalDetection } from './intervals'
import type { SearchableRun } from './search'
import type { LapOrder, LapSortBy } from './laps'
import type { LapComparison, ReferenceComparison, SegmentComparison } from './compare'
import { COURSE_MATCH, type CourseComparison } from './course'
import { referenceSegments } from './compare'

const DASH = '–'
const MILE_M = 1609.344

export interface FormatCtx {
  t: TFunction
  locale: Locale
  units: Units
}

/** Seconds as "17.4 s" under a minute, "1:05.3" under an hour, "3:12:45" from an hour. */
export function fmtSeconds(s: number, locale: Locale): string {
  if (s >= 3600) return fmtClock(s)
  if (s < 60) return `${formatNumber(s, 1, locale)} s`
  const m = Math.floor(s / 60)
  const rest = s - m * 60
  const restStr = formatNumber(rest, 1, locale)
  return `${m}:${rest < 10 ? '0' : ''}${restStr}`
}

/** Elapsed time as m:ss (or h:mm:ss) for "start" positions. */
export function fmtClock(s: number): string {
  const total = Math.round(s)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = total % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`
}

/** Pace in the athlete's unit, rounded to the second ("3:05 /km", "4:58 /mi"). */
export function fmtPace(sPerKm: number | null | undefined, units: Units): string {
  if (sPerKm == null || !Number.isFinite(sPerKm) || sPerKm <= 0) return DASH
  const perUnit = units === 'imperial' ? sPerKm * (MILE_M / 1000) : sPerKm
  const total = Math.round(perUnit)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} /${units === 'imperial' ? 'mi' : 'km'}`
}

/** Metres below 1 km ("103 m"), kilometres from 1 km ("5.02 km"). Miles when units are imperial and the distance is 1 km or more. */
export function fmtDistance(m: number, ctx: FormatCtx): string {
  if (m < 1000) return `${formatNumber(m, Math.abs(m - Math.round(m)) < 0.05 ? 0 : 1, ctx.locale)} m`
  if (ctx.units === 'imperial') return `${formatNumber(m / MILE_M, 2, ctx.locale)} mi`
  return `${formatNumber(m / 1000, 2, ctx.locale)} km`
}

function fmtKm(m: number, ctx: FormatCtx): string {
  return ctx.units === 'imperial' ? `${formatNumber(m / MILE_M, 2, ctx.locale)} mi` : `${formatNumber(m / 1000, 2, ctx.locale)} km`
}

function fmtHr(avg: number | null, max: number | null): string {
  if (avg == null && max == null) return DASH
  return `${avg != null ? Math.round(avg) : DASH} / ${max != null ? Math.round(max) : DASH}`
}

function fmtDelta(v: number | null, locale: Locale): string {
  if (v == null) return DASH
  const r = Math.round(v)
  if (r === 0) return '0 m'
  return `${r > 0 ? '+' : '−'}${formatNumber(Math.abs(r), 0, locale)} m`
}

function col(key: string, label: string, align: TableColumn['align'] = 'right'): TableColumn {
  return { key, label, align }
}

/** Time, pace and heart rate come first so they stay visible on a phone; position columns scroll. */
function segmentColumns(t: TFunction): TableColumn[] {
  return [
    col('index', t('analyst.col.index'), 'left'),
    col('time', t('analyst.col.time')),
    col('pace', t('analyst.col.pace')),
    col('hr', t('analyst.col.hr')),
    col('distance', t('analyst.col.distance')),
    col('start', t('analyst.col.start'), 'left'),
    col('elev', t('analyst.col.elev')),
  ]
}

function segmentCells(index: string, s: SegmentStats, ctx: FormatCtx): Record<string, string> {
  return {
    index,
    start: `${fmtClock(s.startS)} · ${fmtKm(s.startM, ctx)}`,
    distance: fmtDistance(s.distanceM, ctx),
    time: fmtSeconds(s.durationS, ctx.locale),
    pace: fmtPace(s.paceSPerKm, ctx.units),
    hr: fmtHr(s.avgHrBpm, s.maxHrBpm),
    elev: fmtDelta(s.elevationDeltaM, ctx.locale),
  }
}

export interface RunLabel {
  /** YYYY-MM-DD in the athlete's time zone. */
  date: string
  distanceM: number | null
}

function subtitle(run: RunLabel, ctx: FormatCtx): string {
  return run.distanceM ? `${run.date} · ${fmtDistance(run.distanceM, ctx)}` : run.date
}

/** Plain list of measured segments (also used for the per-N-metre breakdown). */
export function segmentsTable(
  title: string,
  segments: SegmentStats[],
  run: RunLabel,
  ctx: FormatCtx,
  footnotes: string[]
): AnalystTable {
  return {
    version: 1,
    title,
    subtitle: subtitle(run, ctx),
    columns: segmentColumns(ctx.t),
    rows: segments.map((s, i) => ({ kind: 'normal', cells: segmentCells(String(i + 1), s, ctx) })),
    footnotes,
  }
}

/** The fastest N non-overlapping windows, with an average row when there are several. */
export function bestSegmentsTable(
  lengthM: number,
  requested: number,
  segments: SegmentStats[],
  run: RunLabel,
  ctx: FormatCtx,
  sourceNote: string
): AnalystTable {
  const { t } = ctx
  const rows: TableRow[] = segments.map((s, i) => ({ kind: 'normal', cells: segmentCells(String(i + 1), s, ctx) }))
  if (segments.length > 1) {
    const total = segments.reduce((a, s) => a + s.durationS, 0)
    const avgTime = total / segments.length
    rows.push({
      kind: 'summary',
      cells: {
        index: t('analyst.row.average'),
        distance: fmtDistance(lengthM, ctx),
        time: fmtSeconds(avgTime, ctx.locale),
        pace: fmtPace((avgTime / lengthM) * 1000, ctx.units),
      },
    })
  }
  const footnotes = [sourceNote, t('analyst.note.shortSegments')]
  if (segments.length < requested) {
    footnotes.unshift(t('analyst.note.fewer', { found: segments.length, requested }))
  }
  return {
    version: 1,
    title: t('analyst.title.best', { count: requested, length: lengthM }),
    subtitle: subtitle(run, ctx),
    columns: segmentColumns(t),
    rows,
    footnotes,
  }
}

/**
 * Laps as recorded by the device or Strava. With `ranking`, `laps` are the selected laps in the
 * order to show them: the first column is the rank by pace in the whole run, `Lap` keeps the
 * number the watch gave the lap (numbered from 1), and the best lap of the selection is highlighted.
 */
export function lapsTable(
  laps: LapSplit[],
  run: RunLabel,
  ctx: FormatCtx,
  ranking?: {
    order: LapOrder
    excludedPartial: number
    sortBy: LapSortBy
    ranks: Map<number, number>
    /** Pace condition applied (s/km), how many full laps it left out, and how many laps were asked for. */
    filter?: { maxPaceSPerKm: number | null; minPaceSPerKm: number | null; outside: number; requested: number | null }
  }
): AnalystTable {
  const { t } = ctx
  const columns = [
    col('index', t(ranking ? 'analyst.col.rank' : 'analyst.col.index'), 'left'),
    ...(ranking ? [col('lap', t('analyst.col.lap'), 'left')] : []),
    col('time', t('analyst.col.time')),
    col('pace', t('analyst.col.pace')),
    col('hr', t('analyst.col.hr')),
    col('distance', t('analyst.col.distance')),
    col('start', t('analyst.col.start'), 'left'),
    col('cadence', t('analyst.col.cadence')),
    col('elev', t('analyst.col.elevGain')),
  ]
  const footnotes = [t('analyst.note.laps')]
  let title = t('analyst.title.laps')
  if (ranking) {
    const key =
      ranking.order === 'fastest'
        ? laps.length === 1 ? 'analyst.title.lapsFastestOne' : 'analyst.title.lapsFastest'
        : laps.length === 1 ? 'analyst.title.lapsSlowestOne' : 'analyst.title.lapsSlowest'
    title = t(key, { count: laps.length })
    const f = ranking.filter
    if (f) {
      const cond = [
        f.maxPaceSPerKm != null ? t('analyst.filter.fasterThan', { pace: fmtPace(f.maxPaceSPerKm, ctx.units) }) : null,
        f.minPaceSPerKm != null ? t('analyst.filter.slowerThan', { pace: fmtPace(f.minPaceSPerKm, ctx.units) }) : null,
      ].filter(Boolean).join(', ')
      title = t(laps.length === 1 ? 'analyst.title.lapsFilteredOne' : 'analyst.title.lapsFiltered', { count: laps.length, cond })
      footnotes.push(t('analyst.note.filtered', { cond, outside: f.outside }))
      if (f.requested != null && laps.length < f.requested) footnotes.push(t('analyst.note.fewerMatch', { found: laps.length, requested: f.requested }))
    }
    footnotes.push(t(ranking.sortBy === 'pace' ? 'analyst.note.ranked' : 'analyst.note.rankedByLap'))
    if (ranking.excludedPartial > 0) footnotes.push(t('analyst.note.partialLaps', { count: ranking.excludedPartial }))
  }
  return {
    version: 1,
    title,
    subtitle: subtitle(run, ctx),
    columns,
    rows: laps.map((l) => ({
      kind: ranking && ranking.ranks.get(l.lapIndex) === 1 ? 'work' : 'normal',
      cells: {
        index: ranking ? String(ranking.ranks.get(l.lapIndex) ?? '') : String(l.lapIndex),
        lap: String(l.lapIndex),
        start: fmtClock(l.startTimeS),
        distance: fmtDistance(l.distanceM, ctx),
        time: fmtClock(l.durationS),
        // From the recorded time and distance: the same number the ranking and the pace filter use.
        pace: fmtPace(l.distanceM > 0 && l.durationS > 0 ? (l.durationS / l.distanceM) * 1000 : null, ctx.units),
        hr: fmtHr(l.avgHrBpm ?? null, l.maxHrBpm ?? null),
        cadence: l.avgCadenceRpm != null ? String(Math.round(l.avgCadenceRpm)) : DASH,
        elev: l.elevationGainM != null ? `${formatNumber(l.elevationGainM, 0, ctx.locale)} m` : DASH,
      },
    })),
    footnotes,
  }
}

/** Interval session: one row per rep and per rest, grouped by set. */
export function intervalsTable(
  detection: Extract<IntervalDetection, { detected: true }>,
  targetRepM: number | null,
  run: RunLabel,
  ctx: FormatCtx,
  sourceNote: string
): AnalystTable {
  const { t } = ctx
  const rows: TableRow[] = []
  let currentSet = 0
  for (const r of detection.reps) {
    if (r.set !== currentSet) {
      currentSet = r.set
      rows.push({ kind: 'set', cells: { index: t('analyst.row.set', { n: r.set }) } })
    }
    rows.push({ kind: 'work', cells: segmentCells(`${r.set}.${r.rep}`, r.stats, ctx) })
    if (r.restAfter) {
      const rest = r.restAfter
      rows.push({
        kind: 'rest',
        cells: {
          index: t('analyst.row.rest'),
          start: fmtClock(rest.startS),
          distance: fmtDistance(rest.distanceM, ctx),
          time: fmtSeconds(rest.durationS, ctx.locale),
          pace: fmtPace(rest.paceSPerKm, ctx.units),
          hr:
            rest.hrStartBpm != null && rest.hrEndBpm != null
              ? t('analyst.hrFromTo', { from: Math.round(rest.hrStartBpm), to: Math.round(rest.hrEndBpm) })
              : DASH,
          elev: fmtDelta(rest.elevationDeltaM, ctx.locale),
        },
      })
    }
  }
  const footnotes = [sourceNote, t('analyst.note.boundaries'), t('analyst.note.restHr')]
  if (targetRepM) {
    footnotes.push(t('analyst.note.exact', { length: targetRepM }))
    const short = detection.reps.filter((r) => !r.exactLength).length
    if (short > 0) footnotes.push(t('analyst.note.unmatched', { count: short, length: targetRepM }))
  }
  return {
    version: 1,
    title: t('analyst.title.intervals'),
    subtitle: subtitle(run, ctx),
    columns: segmentColumns(t),
    rows,
    footnotes,
  }
}

/**
 * Runs that fit a description, latest first, numbered so the athlete can answer "the 2nd".
 * Used when the app must ask which run is meant, and when nothing fits (closest runs).
 */
export function candidatesTable(
  title: string,
  runs: SearchableRun[],
  ctx: FormatCtx,
  footnotes: string[]
): AnalystTable {
  const { t } = ctx
  return {
    version: 1,
    title,
    columns: [
      col('index', t('analyst.col.index'), 'left'),
      col('when', t('analyst.col.date'), 'left'),
      col('distance', t('analyst.col.distance')),
      col('time', t('analyst.col.time')),
      col('pace', t('analyst.col.pace')),
      col('name', t('analyst.col.name'), 'left'),
    ],
    rows: runs.map((r, i) => ({
      kind: 'normal',
      cells: {
        index: String(i + 1),
        when: `${r.localDate} ${r.localTime}`,
        distance: r.distanceM ? fmtDistance(r.distanceM, ctx) : DASH,
        time: r.durationS ? fmtClock(r.durationS) : DASH,
        pace: r.distanceM && r.durationS ? fmtPace((r.durationS / r.distanceM) * 1000, ctx.units) : DASH,
        name: r.name ?? DASH,
      },
    })),
    footnotes,
  }
}

/** "2026-12-08 09:00 · 10.02 km": how a run is named in a comparison. */
export function runName(r: SearchableRun, ctx: FormatCtx, withTime: boolean): string {
  const when = withTime ? `${r.localDate} ${r.localTime}` : r.localDate
  return r.distanceM ? `${when} · ${fmtDistance(r.distanceM, ctx)}` : when
}

function needTime(runs: SearchableRun[]): boolean {
  return new Set(runs.map((r) => r.localDate)).size < runs.length
}

/** Best window of one length in each run, with the gap to the fastest. */
function segmentCompareTableTable(
  lengthM: number,
  cmp: SegmentComparison<SearchableRun>,
  ctx: FormatCtx,
  sourceNote: string
): AnalystTable {
  const { t } = ctx
  const all = [...cmp.rows.map((r) => r.run), ...cmp.notCompared.map((n) => n.run)]
  const withTime = needTime(all)
  const gap = (s: number) => (s < 0.05 ? '–' : `+${fmtSeconds(s, ctx.locale)}`)
  const footnotes = [t('analyst.note.compareSegment', { length: lengthM }), sourceNote]
  for (const n of cmp.notCompared) {
    footnotes.push(
      t(n.reason === 'too_short' ? 'analyst.note.notComparedShort' : 'analyst.note.notComparedNoData', {
        run: runName(n.run, ctx, withTime),
        length: lengthM,
      })
    )
  }
  return {
    version: 1,
    title: t('analyst.title.compareSegment', { length: lengthM }),
    columns: [
      col('index', t('analyst.col.index'), 'left'),
      col('run', t('analyst.col.run'), 'left'),
      col('time', t('analyst.col.time')),
      col('gap', t('analyst.col.gap')),
      col('pace', t('analyst.col.pace')),
      col('hr', t('analyst.col.hr')),
      col('start', t('analyst.col.start'), 'left'),
      col('runLength', t('analyst.col.runLength')),
    ],
    rows: cmp.rows.map((r, i) => ({
      kind: cmp.best && r.run.id === cmp.best.id ? 'work' : 'normal',
      cells: {
        index: String(i + 1),
        // The date alone names the run so Time and Gap stay on screen on a phone; its length is the last column.
        run: withTime ? `${r.run.localDate} ${r.run.localTime}` : r.run.localDate,
        runLength: r.run.distanceM ? fmtDistance(r.run.distanceM, ctx) : DASH,
        time: fmtSeconds(r.segment.durationS, ctx.locale),
        pace: fmtPace(r.segment.paceSPerKm, ctx.units),
        gap: gap(r.gapS),
        hr: fmtHr(r.segment.avgHrBpm, r.segment.maxHrBpm),
        start: `${fmtClock(r.segment.startS)} · ${fmtKm(r.segment.startM, ctx)}`,
      },
    })),
    footnotes,
  }
}

/** Recorded laps of several runs side by side: one row per lap number, one column per run. */
function lapCompareTableTable(
  cmp: Extract<LapComparison<SearchableRun & { laps: never[] }>, { comparable: true }>,
  runs: SearchableRun[],
  ctx: FormatCtx
): AnalystTable {
  const { t } = ctx
  const withTime = needTime(runs)
  const keys = runs.map((_, i) => `r${i}`)
  const header = (r: SearchableRun) => (withTime ? `${r.localDate} ${r.localTime}` : r.localDate)
  const rows: TableRow[] = cmp.lapNumbers.map((n, row) => ({
    kind: 'normal',
    cells: {
      index: String(n),
      ...Object.fromEntries(keys.map((k, i) => [k, fmtPace(cmp.paces[row][i], ctx.units)])),
    },
  }))
  rows.push({
    kind: 'summary',
    cells: {
      index: t('analyst.row.bestLap'),
      ...Object.fromEntries(
        keys.map((k, i) => {
          const b = cmp.bestLap[i]
          return [k, b ? `${fmtPace(b.paceSPerKm, ctx.units)} · ${b.lapIndex}` : DASH]
        })
      ),
    },
  })
  return {
    version: 1,
    title: t('analyst.title.compareLaps', { count: runs.length }),
    subtitle: fmtDistance(cmp.lapLengthM, ctx),
    columns: [col('index', t('analyst.col.lap'), 'left'), ...runs.map((r, i) => col(keys[i], header(r)))],
    rows,
    footnotes: [t('analyst.note.compareLaps'), t('analyst.note.compareBestLap')],
  }
}

/** "+1.3 s", "−0.8 s", "0.0 s": other minus reference, sign explicit. */
function fmtGap(s: number, locale: Locale): string {
  if (Math.abs(s) < 0.05) return fmtSeconds(0, locale)
  return `${s > 0 ? '+' : '−'}${fmtSeconds(Math.abs(s), locale)}`
}

/**
 * The recorded laps of one run (the reference) side by side with the same distance ranges
 * measured on the other runs: one row per reference lap, a pace column per run, a gap column
 * per other run, and a total row when a run covers every segment.
 */
function referenceCompareTableTable(cmp: ReferenceComparison<SearchableRun>, ctx: FormatCtx): AnalystTable {
  const { t } = ctx
  const all = [cmp.reference, ...cmp.others.map((o) => o.run), ...cmp.notCompared.map((n) => n.run)]
  const withTime = needTime(all)
  const date = (r: SearchableRun) => (withTime ? `${r.localDate} ${r.localTime}` : r.localDate)
  const keys = cmp.others.map((_, i) => ({ pace: `p${i}`, gap: `g${i}` }))
  const km = (m: number) => fmtKm(m, ctx).replace(/ (km|mi)$/, '')
  const unitOf = fmtKm(1000, ctx).split(' ').pop()

  const columns: TableColumn[] = [
    col('index', t('analyst.col.index'), 'left'),
    col('segment', unitOf ?? 'km', 'left'),
    col('ref', t('analyst.col.recorded', { date: date(cmp.reference) })),
    ...cmp.others.flatMap((o, i) => [
      col(keys[i].pace, t('analyst.col.measured', { date: date(o.run) })),
      col(keys[i].gap, cmp.others.length === 1 ? t('analyst.col.gapOne') : t('analyst.col.gapVs', { date: date(o.run) })),
    ]),
  ]

  const rows: TableRow[] = cmp.segments.map((seg, i) => ({
    kind: 'normal',
    cells: {
      index: String(seg.lapIndex),
      segment: `${km(seg.startM)}–${km(seg.endM)}`,
      ref: fmtPace(seg.paceSPerKm, ctx.units),
      ...Object.fromEntries(
        cmp.others.flatMap((o, c) => {
          const m = o.measures[i]
          return [
            [keys[c].pace, m ? fmtPace(m.paceSPerKm, ctx.units) : DASH],
            [keys[c].gap, m ? fmtGap(m.durationS - seg.durationS, ctx.locale) : DASH],
          ]
        })
      ),
    },
  }))

  // Total over the whole reference, only for runs that cover every segment (never a partial sum).
  const totalDist = cmp.segments.reduce((a, s) => a + s.distanceM, 0)
  const totalRef = cmp.segments.reduce((a, s) => a + s.durationS, 0)
  if (cmp.segments.length > 1 && totalDist > 0) {
    rows.push({
      kind: 'summary',
      cells: {
        index: t('analyst.row.total'),
        segment: cmp.subset ? DASH : `${km(0)}–${km(totalDist)}`,
        ref: fmtPace((totalRef / totalDist) * 1000, ctx.units),
        ...Object.fromEntries(
          cmp.others.flatMap((o, c) => {
            const full = o.measures.every((m) => m != null)
            const time = full ? o.measures.reduce((a, m) => a + (m ? m.durationS : 0), 0) : 0
            return [
              [keys[c].pace, full ? fmtPace((time / totalDist) * 1000, ctx.units) : DASH],
              [keys[c].gap, full ? fmtGap(time - totalRef, ctx.locale) : DASH],
            ]
          })
        ),
      },
    })
  }

  const footnotes = [t('analyst.note.refLaps', { run: runName(cmp.reference, ctx, withTime) })]
  for (const o of cmp.others) {
    const missing = o.measures.filter((m) => m == null).length
    if (missing > 0) {
      footnotes.push(t('analyst.note.coversOnly', { run: runName(o.run, ctx, withTime), km: fmtKm(o.coveredM, ctx), count: missing }))
    }
    if (o.driftPct != null && Math.abs(o.driftPct) >= 1) {
      footnotes.push(
        t('analyst.note.distanceDrift', {
          run: runName(o.run, ctx, withTime),
          pct: formatNumber(Math.abs(o.driftPct), 1, ctx.locale),
          m: Math.round((Math.abs(o.driftPct) / 100) * totalDist),
        })
      )
    }
  }
  for (const n of cmp.notCompared) footnotes.push(t('analyst.note.notComparedNoData', { run: runName(n.run, ctx, withTime) }))

  return {
    version: 1,
    title: t('analyst.title.compareRefLaps', { date: date(cmp.reference) }),
    columns,
    rows,
    footnotes,
  }
}

/**
 * Selected recorded laps of the reference run next to the time each other run took on the same
 * stretch of road (found by GPS). One row per lap; a lap another run passed several times gets one
 * row per pass, numbered "3 (2)". A dash means the run did not run that stretch.
 */
function courseCompareTableTable(cmp: CourseComparison<SearchableRun>, ctx: FormatCtx): AnalystTable {
  const { t } = ctx
  const all = [cmp.reference, ...cmp.others.map((o) => o.run), ...cmp.notCompared.map((n) => n.run)]
  const withTime = needTime(all)
  const date = (r: SearchableRun) => (withTime ? `${r.localDate} ${r.localTime}` : r.localDate)
  const keys = cmp.others.map((_, i) => ({ pace: `p${i}`, gap: `g${i}` }))
  const km = (m: number) => fmtKm(m, ctx).replace(/ (km|mi)$/, '')
  const unitOf = fmtKm(1000, ctx).split(' ').pop()
  // Positions come from ALL laps of the reference run, so a subset (laps 1, 3, 5) keeps its real km.
  const ranges = new Map(referenceSegments(cmp.allLaps).map((s) => [s.lapIndex, s]))
  const columns: TableColumn[] = [
    col('index', t('analyst.col.index'), 'left'),
    col('segment', unitOf ?? 'km', 'left'),
    col('ref', t('analyst.col.recorded', { date: date(cmp.reference) })),
    ...cmp.others.flatMap((o, i) => [
      col(keys[i].pace, t('analyst.col.sameStretch', { date: date(o.run) })),
      col(keys[i].gap, cmp.others.length === 1 ? t('analyst.col.gapOne') : t('analyst.col.gapVs', { date: date(o.run) })),
    ]),
  ]
  const rows: TableRow[] = []
  const footnotes: string[] = [
    t('analyst.note.course', { radius: COURSE_MATCH.endpointRadiusM, path: COURSE_MATCH.pathToleranceM }),
  ]
  let multi = false
  let allSingle = cmp.others.length > 0
  for (const lap of cmp.laps) {
    const refPace = lap.distanceM > 0 ? (lap.durationS / lap.distanceM) * 1000 : null
    const locs = cmp.others.map((o) => o.locations.find((l) => l.lapIndex === lap.lapIndex))
    const passCount = Math.max(1, ...locs.map((l) => (l && l.ok ? l.passes.length : 0)))
    if (passCount > 1) multi = true
    if (locs.some((l) => !l || !l.ok || l.passes.length !== 1)) allSingle = false
    const seg = ranges.get(lap.lapIndex)
    for (let p = 0; p < passCount; p++) {
      rows.push({
        kind: 'normal',
        cells: {
          index: passCount > 1 ? `${lap.lapIndex} (${p + 1})` : String(lap.lapIndex),
          segment: seg ? `${km(seg.startM)}–${km(seg.endM)}` : DASH,
          ref: fmtPace(refPace, ctx.units),
          ...Object.fromEntries(
            locs.flatMap((l, c) => {
              const pass = l && l.ok ? l.passes[p] : undefined
              return [
                [keys[c].pace, pass ? fmtPace(pass.paceSPerKm, ctx.units) : DASH],
                [keys[c].gap, pass ? fmtGap(pass.durationS - lap.durationS, ctx.locale) : DASH],
              ]
            })
          ),
        },
      })
    }
    cmp.others.forEach((o, c) => {
      const l = locs[c]
      if (!l) return
      if (!l.ok) {
        footnotes.push(
          t(l.reason === 'too_short_to_locate' ? 'analyst.note.lapTooShort' : 'analyst.note.lapNoTrack', { lap: lap.lapIndex, min: COURSE_MATCH.minLapM })
        )
      } else if (l.passes.length === 0) {
        footnotes.push(t('analyst.note.stretchNotRun', { lap: lap.lapIndex, run: runName(o.run, ctx, withTime) }))
      }
    })
  }
  if (allSingle && cmp.laps.length > 1) {
    const refTime = cmp.laps.reduce((a, l) => a + l.durationS, 0)
    const refDist = cmp.laps.reduce((a, l) => a + l.distanceM, 0)
    rows.push({
      kind: 'summary',
      cells: {
        index: t('analyst.row.total'),
        segment: DASH,
        ref: fmtPace(refDist > 0 ? (refTime / refDist) * 1000 : null, ctx.units),
        ...Object.fromEntries(
          cmp.others.flatMap((o, c) => {
            const passes = cmp.laps.map((lap) => {
              const l = o.locations.find((x) => x.lapIndex === lap.lapIndex)
              return l && l.ok ? l.passes[0] : null
            })
            const time = passes.reduce((a, p) => a + (p ? p.durationS : 0), 0)
            const dist = passes.reduce((a, p) => a + (p ? p.distanceM : 0), 0)
            return [
              [keys[c].pace, fmtPace(dist > 0 ? (time / dist) * 1000 : null, ctx.units)],
              [keys[c].gap, fmtGap(time - refTime, ctx.locale)],
            ]
          })
        ),
      },
    })
  }
  if (multi) footnotes.push(t('analyst.note.passes'))
  for (const n of cmp.notCompared) footnotes.push(t('analyst.note.noGps', { run: runName(n.run, ctx, withTime) }))
  return {
    version: 1,
    title: t('analyst.title.compareCourse', { date: date(cmp.reference) }),
    columns,
    rows,
    footnotes,
  }
}

const MILE_KM = 1.609344

/** A pace in s/km as seconds per the athlete's unit, rounded to 0.1 s; null stays null. */
function chartPace(sPerKm: number | null | undefined, ctx: FormatCtx): number | null {
  if (sPerKm == null || !Number.isFinite(sPerKm) || sPerKm <= 0) return null
  const v = ctx.units === 'imperial' ? sPerKm * MILE_KM : sPerKm
  return Math.round(v * 10) / 10
}

function oneLine(label: string): string {
  return label.replace(/\s*\n\s*/g, ' ')
}

/**
 * The chart for a comparison table: same categories (rows that are not totals or set headers),
 * one series per pace column, values from the same numbers as the table cells.
 */
export function chartFor(
  table: AnalystTable,
  ctx: FormatCtx,
  kind: AnalystChart['kind'],
  categories: string[],
  series: { key: string; label: string; values: (number | null | undefined)[] }[]
): AnalystTable {
  const chart: AnalystChart = {
    version: 1,
    metric: 'pace',
    perUnit: ctx.units === 'imperial' ? 'mi' : 'km',
    xLabel: oneLine(table.columns[0]?.label ?? ''),
    categories,
    series: series.map((s) => ({ key: s.key, label: oneLine(s.label), values: s.values.map((v) => chartPace(v, ctx)) })),
    kind,
  }
  return { ...table, chart }
}

/** Fastest segment in each run: one bar per run. */
export function segmentCompareTable(
  lengthM: number,
  cmp: SegmentComparison<SearchableRun>,
  ctx: FormatCtx,
  sourceNote: string
): AnalystTable {
  const table = segmentCompareTableTable(lengthM, cmp, ctx, sourceNote)
  return chartFor(
    table,
    ctx,
    'bar',
    table.rows.map((r) => r.cells.run),
    [{ key: 'pace', label: ctx.t('analyst.col.pace'), values: cmp.rows.map((r) => r.segment.paceSPerKm) }]
  )
}

/** Recorded laps of several runs, lap by lap: one curve per run. */
export function lapCompareTable(
  cmp: Extract<LapComparison<SearchableRun & { laps: never[] }>, { comparable: true }>,
  runs: SearchableRun[],
  ctx: FormatCtx
): AnalystTable {
  const table = lapCompareTableTable(cmp, runs, ctx)
  return chartFor(
    table,
    ctx,
    'line',
    cmp.lapNumbers.map(String),
    runs.map((_, i) => ({ key: `r${i}`, label: table.columns[i + 1].label, values: cmp.paces.map((row) => row[i]) }))
  )
}

/** Recorded laps of one run against the same distances of the others: bars side by side per lap. */
export function referenceCompareTable(cmp: ReferenceComparison<SearchableRun>, ctx: FormatCtx): AnalystTable {
  const table = referenceCompareTableTable(cmp, ctx)
  const label = (key: string) => table.columns.find((c) => c.key === key)?.label ?? key
  return chartFor(table, ctx, 'bar', cmp.segments.map((s) => String(s.lapIndex)), [
    { key: 'ref', label: label('ref'), values: cmp.segments.map((s) => s.paceSPerKm) },
    ...cmp.others.map((o, c) => ({ key: `p${c}`, label: label(`p${c}`), values: o.measures.map((m) => m?.paceSPerKm ?? null) })),
  ])
}

/** Recorded laps on the same stretches of road: bars side by side per lap (one category per pass). */
export function courseCompareTable(cmp: CourseComparison<SearchableRun>, ctx: FormatCtx): AnalystTable {
  const table = courseCompareTableTable(cmp, ctx)
  const label = (key: string) => table.columns.find((c) => c.key === key)?.label ?? key
  const categories: string[] = []
  const ref: (number | null)[] = []
  const others: (number | null)[][] = cmp.others.map(() => [])
  // Same rows as the table: one per lap, or one per pass when a lap was run several times.
  for (const lap of cmp.laps) {
    const locs = cmp.others.map((o) => o.locations.find((l) => l.lapIndex === lap.lapIndex))
    const passCount = Math.max(1, ...locs.map((l) => (l && l.ok ? l.passes.length : 0)))
    for (let p = 0; p < passCount; p++) {
      categories.push(passCount > 1 ? `${lap.lapIndex} (${p + 1})` : String(lap.lapIndex))
      ref.push(lap.distanceM > 0 ? (lap.durationS / lap.distanceM) * 1000 : null)
      locs.forEach((l, c) => others[c].push(l && l.ok ? (l.passes[p]?.paceSPerKm ?? null) : null))
    }
  }
  return chartFor(table, ctx, 'bar', categories, [
    { key: 'ref', label: label('ref'), values: ref },
    ...cmp.others.map((_, c) => ({ key: `p${c}`, label: label(`p${c}`), values: others[c] })),
  ])
}
