'use client'

import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'
import { fmtPaceValue } from '@/lib/ai/analyst/chart-math'
import { useChartTooltipDismiss } from '@/hooks/use-chart-tooltip-dismiss'
import { SERIES_COLORS } from '@/components/chat/analyst-chart'
import type { CompareCurves as Curves } from '@/lib/activities/compare/types'

type Metric = 'pace' | 'hr' | 'altitude'

const TICK = { fontSize: 11, fill: 'var(--muted-foreground)' }
const TOOLTIP_STYLE = { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }

/** Seconds as a signed gap: "+12" slower, "-5" faster. */
function fmtGap(v: number): string {
  const r = Math.round(v)
  return r > 0 ? `+${r}` : `${r}`
}

/**
 * Curves along the distance, one line per run: pace, heart rate or elevation, and the time gap to
 * the reference below (above zero = slower). The two charts share a tooltip position. Data keys are
 * positional (s0..sN), never run ids. Every value comes from the server.
 */
export function CompareCurves({ curves, referenceId }: { curves: Curves; referenceId?: string }) {
  const t = useT()
  const { ref: mainRef, tooltipActive: mainActive, handlers: mainHandlers } = useChartTooltipDismiss()
  const { ref: gapRef, tooltipActive: gapActive, handlers: gapHandlers } = useChartTooltipDismiss()
  const metrics = useMemo(() => (['pace', ...(curves.hasHr ? ['hr'] : []), ...(curves.hasAltitude ? ['altitude'] : [])] as Metric[]), [curves.hasHr, curves.hasAltitude])
  const [metric, setMetric] = useState<Metric>('pace')
  const [shown, setShown] = useState<Set<string>>(() => new Set(curves.keys))

  const rows = useMemo(
    () =>
      curves.distance.map((d, i) => ({
        x: d,
        ...Object.fromEntries(curves.keys.flatMap((k, j) => [[k, curves[metric][j][i]], [`g${k}`, curves.gapS[j][i]]])),
      })),
    [curves, metric]
  )

  function toggle(key: string) {
    setShown((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        if (next.size > 1) next.delete(key) // keep at least one run on the chart
      } else next.add(key)
      return next
    })
  }

  const unit = metric === 'altitude' ? curves.altitudeUnit : curves.unit
  const fmt = (v: number) => (metric === 'pace' ? `${fmtPaceValue(v)} /${curves.unit}` : metric === 'hr' ? `${Math.round(v)} bpm` : `${Math.round(v)} ${curves.altitudeUnit}`)
  const hint =
    metric === 'pace' ? t('compare.curves.paceHint', { unit: curves.unit }) : metric === 'hr' ? t('compare.curves.hrHint') : t('compare.curves.altitudeHint', { unit })
  const xAxis = (
    <XAxis
      dataKey="x"
      type="number"
      domain={[0, 'dataMax']}
      tickFormatter={(v: number) => String(Math.round(v * 10) / 10)}
      tick={TICK}
      tickLine={false}
      allowDecimals
    />
  )
  const margin = { top: 8, right: 16, bottom: 0, left: 0 }
  const visible = curves.keys.map((k, i) => ({ key: k, label: curves.labels[i], color: SERIES_COLORS[i % SERIES_COLORS.length] })).filter((s) => shown.has(s.key))

  return (
    <div className="space-y-3" data-testid="compare-curves">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-[var(--muted)] p-0.5" role="group" aria-label={t('compare.curves.metric')}>
          {metrics.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={metric === m}
              onClick={() => setMetric(m)}
              className={cn(
                'min-h-8 rounded-md px-2.5 text-xs font-medium',
                metric === m ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)]'
              )}
            >
              {t(`compare.curves.${m}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('compare.curves.runs')}>
          {curves.keys.map((k, i) => {
            const on = shown.has(k)
            const color = SERIES_COLORS[i % SERIES_COLORS.length]
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                aria-label={t('compare.curves.toggle', { name: curves.labels[i] })}
                onClick={() => toggle(k)}
                className={cn(
                  'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors',
                  on ? 'border-[var(--border)] text-[var(--foreground)]' : 'border-dashed border-[var(--border)] text-[var(--muted-foreground)] opacity-60'
                )}
              >
                <span aria-hidden className="size-2.5 rounded-full" style={{ background: on ? color : 'transparent', border: `2px solid ${color}` }} />
                {curves.labels[i]}
              </button>
            )
          })}
        </div>
      </div>

      <figure className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-2 pb-2 pt-3" data-testid="compare-curve-main" data-metric={metric}>
        <figcaption className="px-1 pb-2 text-[11px] text-[var(--muted-foreground)]">{hint}</figcaption>
        <div className="h-60 w-full min-w-0 overflow-hidden" ref={mainRef} {...mainHandlers}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
            <LineChart data={rows} margin={margin} syncId="compare-curves">
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              {xAxis}
              <YAxis
                reversed={metric === 'pace'}
                domain={['auto', 'auto']}
                width={44}
                tickFormatter={(v: number) => (metric === 'pace' ? fmtPaceValue(v) : String(Math.round(v)))}
                tick={TICK}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                active={mainActive}
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(l) => `${Number(l).toFixed(2)} ${curves.unit}`}
                formatter={(v, name) => [v == null ? t('compare.curves.noValue') : fmt(Number(v)), String(name)]}
              />
              {visible.map((s) => (
                <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </figure>

      <figure className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-2 pb-2 pt-3" data-testid="compare-curve-gap">
        <figcaption className="px-1 pb-0.5 text-sm font-semibold">{t('compare.curves.gap')}</figcaption>
        <p className="px-1 pb-2 text-[11px] text-[var(--muted-foreground)]">{t('compare.curves.gapHint')}</p>
        {referenceId && curves.runIds[0] !== referenceId && (
          <p className="px-1 pb-2 text-[11px] text-[var(--muted-foreground)]" data-testid="compare-gap-note">
            {t('compare.curves.gapNote', { run: curves.labels[0] })}
          </p>
        )}
        <div className="h-44 w-full min-w-0 overflow-hidden" ref={gapRef} {...gapHandlers}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
            <LineChart data={rows} margin={margin} syncId="compare-curves">
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              {xAxis}
              <YAxis domain={['auto', 'auto']} width={44} tickFormatter={fmtGap} tick={TICK} tickLine={false} axisLine={false} />
              <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeDasharray="4 4" />
              <Tooltip
                active={gapActive}
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(l) => `${Number(l).toFixed(2)} ${curves.unit}`}
                formatter={(v, name) => [v == null ? t('compare.curves.noValue') : t('compare.curves.seconds', { value: fmtGap(Number(v)) }), String(name)]}
              />
              {visible.map((s) => (
                <Line key={s.key} dataKey={`g${s.key}`} name={s.label} stroke={s.color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </figure>
    </div>
  )
}
