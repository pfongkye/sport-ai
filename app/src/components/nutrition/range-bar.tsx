import type { NumberRange } from '@/lib/athlete/formulas'

/**
 * A suggested range as a band on a bar, with an amount as a fill from zero. Decoration only: the
 * text next to it states the range and the amount, so the bar is hidden from assistive technology.
 */
export function RangeBar({ range, value, color }: { range: NumberRange; value: number; color: string }) {
  const scaleMax = Math.max(range.max * 1.15, value, 1)
  const pct = (n: number) => `${Math.min(100, Math.max(0, (n / scaleMax) * 100))}%`
  return (
    <div className="relative mt-1 h-2.5 overflow-hidden rounded-full bg-[var(--border)]" aria-hidden>
      <div className="absolute inset-y-0 left-0 rounded-full opacity-70" style={{ width: pct(value), background: color }} />
      <div
        className="absolute inset-y-0 border-x-2 border-[var(--foreground)]/60 bg-[var(--foreground)]/10"
        style={{ left: pct(range.min), width: `calc(${pct(range.max)} - ${pct(range.min)})` }}
      />
    </div>
  )
}
