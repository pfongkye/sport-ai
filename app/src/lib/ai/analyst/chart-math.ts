import type { AnalystChart } from './table-block'

/** 245 -> "4:05". */
export function fmtPaceValue(seconds: number): string {
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/**
 * Y range for the visible part of the chart: the slowest and fastest visible paces, widened by
 * 5% (at least 5 s) so bars and points do not touch the edges. null when nothing is visible.
 */
export function paceDomain(chart: AnalystChart, shown: Set<string>, from: number, to: number): [number, number] | null {
  const vals = chart.series
    .filter((s) => shown.has(s.key))
    .flatMap((s) => s.values.slice(from, to + 1))
    .filter((v): v is number => v != null)
  if (!vals.length) return null
  const lo = Math.min(...vals)
  const hi = Math.max(...vals)
  const pad = Math.max(5, (hi - lo) * 0.05)
  return [Math.max(0, Math.floor((lo - pad) / 5) * 5), Math.ceil((hi + pad) / 5) * 5]
}
