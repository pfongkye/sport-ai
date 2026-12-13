import type { LapSplit } from '@/types/activity'
import type { RunSeries, TrackPoint } from './series'

/**
 * Fixed thresholds for finding "the same stretch of road" in another run. Watch GPS is usually
 * within 5 to 15 m, and drifts to 20 to 30 m in a city or under trees. Change a value here and
 * the matching changes; course.test.ts pins them on purpose.
 */
export const COURSE_MATCH = {
  /** The other run must pass within this distance of the lap's start point and of its end point. */
  endpointRadiusM: 25,
  /** Every point of one path must be within this distance of the other path (same road, no detour). */
  pathToleranceM: 30,
  /** Paths are compared at points this far apart along them. */
  pathSampleStepM: 25,
  /** A lap may start or end this long outside the GPS track (the watch stops recording a second early). */
  trackEdgeToleranceS: 10,
  /** Shorter laps cannot be located reliably with watch GPS. */
  minLapM: 100,
  /** The other run's distance over the stretch may differ by this much (the larger of the two). */
  lengthToleranceM: 50,
  lengthToleranceRatio: 0.1,
} as const

const R_EARTH = 6371000

interface XY {
  x: number
  y: number
}

/** Local flat projection in metres around `lat0` (accurate to well under 1 m over a few km). */
function projector(lat0: number) {
  const k = Math.cos((lat0 * Math.PI) / 180)
  return (lat: number, lng: number): XY => ({
    x: ((lng * Math.PI) / 180) * R_EARTH * k,
    y: ((lat * Math.PI) / 180) * R_EARTH,
  })
}

interface PPoint extends XY {
  t: number
  d: number
}

function closestOnSegment(p: XY, a: XY, b: XY): { dist: number; f: number } {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const f = len2 > 0 ? Math.min(Math.max(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0), 1) : 0
  const x = a.x + f * dx
  const y = a.y + f * dy
  return { dist: Math.hypot(p.x - x, p.y - y), f }
}

function distToPolyline(p: XY, poly: XY[]): number {
  if (poly.length === 1) return Math.hypot(p.x - poly[0].x, p.y - poly[0].y)
  let best = Infinity
  for (let i = 1; i < poly.length; i++) {
    const c = closestOnSegment(p, poly[i - 1], poly[i]).dist
    if (c < best) best = c
  }
  return best
}

/** Position at time t on the projected track (linear between samples). null outside it. */
function pointAtTime(track: PPoint[], t: number): PPoint | null {
  if (!track.length || t < track[0].t || t > track[track.length - 1].t) return null
  let lo = 0
  let hi = track.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (track[mid].t <= t) lo = mid
    else hi = mid
  }
  const a = track[lo]
  const b = track[hi]
  const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0
  return { t, d: a.d + f * (b.d - a.d), x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y) }
}

/** The track between two times, ends interpolated. */
function subTrack(track: PPoint[], t0: number, t1: number): PPoint[] {
  const a = pointAtTime(track, t0)
  const b = pointAtTime(track, t1)
  if (!a || !b) return []
  return [a, ...track.filter((p) => p.t > t0 && p.t < t1), b]
}

/** Points every `step` metres along a path (first and last included). */
function resample(path: PPoint[], step: number): XY[] {
  if (path.length < 2) return path.slice()
  const out: XY[] = [path[0]]
  let next = path[0].d + step
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]
    const b = path[i]
    while (b.d >= next && b.d > a.d) {
      const f = (next - a.d) / (b.d - a.d)
      out.push({ x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y) })
      next += step
    }
  }
  out.push(path[path.length - 1])
  return out
}

interface Passage {
  /** Time and distance at the point closest to the target. */
  t: number
  d: number
  /** When the track entered and left the radius around the target. */
  enterT: number
  leaveT: number
}

/** Every time the track passes within `radius` of a point: one entry per visit, at its closest point. */
function passagesNear(track: PPoint[], target: XY, radius: number): Passage[] {
  const out: Passage[] = []
  let group: { best: { dist: number; t: number; d: number }; enterT: number; leaveT: number } | null = null
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1]
    const b = track[i]
    const c = closestOnSegment(target, a, b)
    if (c.dist <= radius) {
      const t = a.t + c.f * (b.t - a.t)
      const d = a.d + c.f * (b.d - a.d)
      if (!group) group = { best: { dist: c.dist, t, d }, enterT: a.t, leaveT: b.t }
      else {
        group.leaveT = b.t
        if (c.dist < group.best.dist) group.best = { dist: c.dist, t, d }
      }
    } else if (group) {
      out.push({ t: group.best.t, d: group.best.d, enterT: group.enterT, leaveT: group.leaveT })
      group = null
    }
  }
  if (group) out.push({ t: group.best.t, d: group.best.d, enterT: group.enterT, leaveT: group.leaveT })
  return out
}

function project(track: TrackPoint[], proj: (lat: number, lng: number) => XY): PPoint[] {
  return track.map((p) => ({ t: p.t, d: p.d, ...proj(p.lat, p.lng) }))
}

export interface CoursePass {
  startS: number
  endS: number
  durationS: number
  /** The other run's own distance over the stretch. */
  distanceM: number
  paceSPerKm: number
}

export type LapLocation =
  | { lapIndex: number; ok: true; startM: number; endM: number; lengthM: number; passes: CoursePass[] }
  | { lapIndex: number; ok: false; reason: 'too_short_to_locate' | 'outside_reference_track' }

/** Time range of each lap on the run's own clock: from its start to the next lap's start (or its own duration for the last). */
function lapTimeRanges(laps: LapSplit[]): Map<number, [number, number]> {
  const ordered = [...laps].sort((a, b) => a.startTimeS - b.startTimeS || a.lapIndex - b.lapIndex)
  const out = new Map<number, [number, number]>()
  ordered.forEach((l, i) => {
    const next = ordered[i + 1]
    const end = next ? next.startTimeS : l.startTimeS + l.durationS
    out.set(l.lapIndex, [l.startTimeS, Math.max(end, l.startTimeS)])
  })
  return out
}

/**
 * Find, in another run, the same stretch of road as each selected lap of the reference run.
 * A pass counts when the other run goes within `endpointRadiusM` of the lap's start point, then
 * later within `endpointRadiusM` of its end point, its distance in between is within the length
 * tolerance, and the two paths stay within `pathToleranceM` of each other both ways (same road,
 * same direction, no detour). Every pass is returned in order: a loop course gives several;
 * nothing is picked.
 */
export function locateLaps(
  reference: { track: TrackPoint[]; laps: LapSplit[] },
  other: { track: TrackPoint[] },
  lapNumbers: number[]
): LapLocation[] {
  const cfg = COURSE_MATCH
  if (reference.track.length < 2 || other.track.length < 2) return []
  const proj = projector(reference.track[0].lat)
  const ref = project(reference.track, proj)
  const oth = project(other.track, proj)
  const ranges = lapTimeRanges(reference.laps)

  return lapNumbers.map((lapIndex): LapLocation => {
    const range = ranges.get(lapIndex)
    const first = ref[0].t
    const last = ref[ref.length - 1].t
    const inside = range && range[0] >= first - cfg.trackEdgeToleranceS && range[1] <= last + cfg.trackEdgeToleranceS
    const path = range && inside ? subTrack(ref, Math.max(range[0], first), Math.min(range[1], last)) : []
    if (path.length < 2) return { lapIndex, ok: false, reason: 'outside_reference_track' }
    const lengthM = path[path.length - 1].d - path[0].d
    if (lengthM < cfg.minLapM) return { lapIndex, ok: false, reason: 'too_short_to_locate' }

    const start = path[0]
    const end = path[path.length - 1]
    const closed = Math.hypot(start.x - end.x, start.y - end.y) <= 2 * cfg.endpointRadiusM
    const tol = Math.max(cfg.lengthToleranceM, cfg.lengthToleranceRatio * lengthM)
    const refSamples = resample(path, cfg.pathSampleStepM)
    const starts = passagesNear(oth, start, cfg.endpointRadiusM)
    const ends = passagesNear(oth, end, cfg.endpointRadiusM)

    const passes: CoursePass[] = []
    let busyUntil = -Infinity
    for (const s of starts) {
      if (s.t < busyUntil) continue
      for (const e of ends) {
        if (e.t <= s.t) continue
        if (closed && e.enterT <= s.leaveT) continue // a loop lap: the run must leave the start first
        const len = e.d - s.d
        if (len < lengthM - tol) continue
        if (len > lengthM + tol) break
        const seg = subTrack(oth, s.t, e.t)
        const sameRoad =
          seg.length >= 2 &&
          refSamples.every((p) => distToPolyline(p, seg) <= cfg.pathToleranceM) &&
          resample(seg, cfg.pathSampleStepM).every((p) => distToPolyline(p, path) <= cfg.pathToleranceM)
        if (!sameRoad) continue
        passes.push({ startS: s.t, endS: e.t, durationS: e.t - s.t, distanceM: len, paceSPerKm: ((e.t - s.t) / len) * 1000 })
        busyUntil = e.t
        break
      }
    }
    return { lapIndex, ok: true, startM: start.d, endM: end.d, lengthM, passes }
  })
}

export interface CourseComparison<T> {
  reference: T
  /** The selected laps, in lap order. */
  laps: LapSplit[]
  /** All laps of the reference run (to place the selected ones by distance). */
  allLaps: LapSplit[]
  others: { run: T; locations: LapLocation[] }[]
  notCompared: { run: T; reason: 'no_gps' }[]
}

/** Locate the selected reference laps in each other run that has a GPS track. */
export function compareOnCourse<T>(
  reference: { run: T; series: RunSeries; laps: LapSplit[] },
  others: { run: T; series: RunSeries | null }[],
  lapNumbers: number[]
): CourseComparison<T> {
  const selected = reference.laps.filter((l) => lapNumbers.includes(l.lapIndex))
  const result: CourseComparison<T> = { reference: reference.run, laps: selected, allLaps: reference.laps, others: [], notCompared: [] }
  for (const o of others) {
    if (!o.series?.track || o.series.track.length < 2) {
      result.notCompared.push({ run: o.run, reason: 'no_gps' })
      continue
    }
    result.others.push({ run: o.run, locations: locateLaps({ track: reference.series.track!, laps: reference.laps }, { track: o.series.track }, lapNumbers) })
  }
  return result
}
