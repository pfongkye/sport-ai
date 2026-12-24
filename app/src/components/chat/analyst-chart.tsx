'use client'

import { useMemo, useState } from 'react'
import { Bar, BarChart, Brush, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'
import type { AnalystChart } from '@/lib/ai/analyst/table-block'
import { fmtPaceValue, paceDomain } from '@/lib/ai/analyst/chart-math'
import { useChartTooltipDismiss } from '@/hooks/use-chart-tooltip-dismiss'

/** Reference run first (orange, like the activity track), then blue, green, purple, red, teal. */
export const SERIES_COLORS = ['#f97316', '#3b82f6', '#22c55e', '#a855f7', '#ef4444', '#14b8a6']

/** The brush (zoom) appears from this many categories; fewer fit on screen anyway. */
export const ZOOM_MIN_CATEGORIES = 4

interface Props {
  chart: AnalystChart
  title: string
  /** Full screen: the chart takes all the height left instead of a fixed 240 px. */
  fill?: boolean
  /** Content is turned by CSS: Recharts pointer maths is wrong then, so tooltip and brush are left out. */
  rotated?: boolean
}

/**
 * A comparison chart. Curves: pace axis reversed (faster at the top); bars grow from the bottom,
 * so a shorter bar is a faster pace (a reversed axis made bars hang from the top). One series per run that can be
 * hidden and shown again (at least one stays), bars or curves, and a brush to zoom on a range
 * of laps; the y axis follows the zoomed range. All values come from the server.
 */
export function AnalystChartView({ chart, title, fill = false, rotated = false }: Props) {
  const t = useT()
  const { ref: tipRef, tooltipActive, handlers: tipHandlers } = useChartTooltipDismiss()
  const [kind, setKind] = useState<AnalystChart['kind']>(chart.kind)
  const [shown, setShown] = useState<Set<string>>(() => new Set(chart.series.map((s) => s.key)))
  const last = chart.categories.length - 1
  const [range, setRange] = useState<[number, number]>([0, last])
  const [from, to] = range
  const zoomable = chart.categories.length >= ZOOM_MIN_CATEGORIES

  const data = useMemo(
    () =>
      chart.categories.map((c, i) => ({
        x: c,
        // Data keys are s0, s1, ... never the series key: recharts spreads each row into the bar
        // elements, and a key such as "ref" became a React ref and crashed the chart.
        ...Object.fromEntries(chart.series.map((s, j) => [`s${j}`, s.values[i]])),
      })),
    [chart]
  )
  const domain = paceDomain(chart, shown, from, to) ?? ['auto', 'auto']
  const unit = chart.perUnit

  function toggle(key: string) {
    setShown((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        if (next.size > 1) next.delete(key) // keep at least one run on the chart
      } else next.add(key)
      return next
    })
  }

  const visibleSeries = chart.series
    .map((s, i) => ({ ...s, dataKey: `s${i}`, color: SERIES_COLORS[i % SERIES_COLORS.length] }))
    .filter((s) => shown.has(s.key))
  const common = {
    data,
    margin: { top: 8, right: 16, bottom: 0, left: 0 },
  }
  const axes = (
    <>
      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
      <XAxis dataKey="x" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickLine={false} interval="preserveStartEnd" />
      <YAxis
        reversed={kind === 'line'}
        domain={domain}
        width={40}
        tickFormatter={(v: number) => fmtPaceValue(v)}
        tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
        tickLine={false}
        axisLine={false}
        allowDataOverflow
      />
      {!rotated && (
      <Tooltip
        active={tooltipActive}
        cursor={{ fill: 'var(--muted)', opacity: 0.4 }}
        contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
        labelFormatter={(l) => `${chart.xLabel} ${l}`}
        formatter={(v, name) => [v == null ? t('analyst.chart.noValue') : `${fmtPaceValue(Number(v))} /${unit}`, String(name)]}
      />
      )}
      {zoomable && !rotated && (
        <Brush
          dataKey="x"
          height={26}
          travellerWidth={12}
          startIndex={from}
          endIndex={to}
          stroke="var(--primary)"
          fill="var(--card)"
          onChange={(r) => {
            if (typeof r.startIndex === 'number' && typeof r.endIndex === 'number') setRange([r.startIndex, r.endIndex])
          }}
        />
      )}
    </>
  )

  return (
    <div className={cn('px-2 pb-2', fill && 'flex h-full min-h-0 flex-col')} role="group" aria-label={t('analyst.chart.label', { title })}>
      <div className="flex flex-wrap items-center gap-1.5 px-1 pb-2" role="group" aria-label={t('analyst.chart.series')}>
        {chart.series.map((s, i) => {
          const on = shown.has(s.key)
          return (
            <button
              key={s.key}
              type="button"
              aria-pressed={on}
              aria-label={t('analyst.chart.toggle', { name: s.label })}
              onClick={() => toggle(s.key)}
              className={cn(
                'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors',
                on ? 'border-[var(--border)] text-[var(--foreground)]' : 'border-dashed border-[var(--border)] text-[var(--muted-foreground)] opacity-60'
              )}
            >
              <span
                aria-hidden
                className="size-2.5 rounded-full"
                style={{ background: on ? SERIES_COLORS[i % SERIES_COLORS.length] : 'transparent', border: `2px solid ${SERIES_COLORS[i % SERIES_COLORS.length]}` }}
              />
              {s.label}
            </button>
          )
        })}
      </div>
      <p className="px-1 pb-1 text-[11px] text-[var(--muted-foreground)]">
        {t(kind === 'line' ? 'analyst.chart.faster' : 'analyst.chart.shorterFaster', { unit })}
      </p>
      {/* Fixed height (or, in full screen, the flex space left), clipped width and a debounced observer: the chart cannot resize itself into a loop. */}
      <div className={cn('relative w-full min-w-0 overflow-hidden', fill ? 'min-h-0 flex-1' : 'h-60')} data-testid="analyst-chart" data-kind={kind} ref={tipRef} {...tipHandlers}>
        <div className="absolute inset-0">
        <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
          {kind === 'bar' ? (
            <BarChart {...common} barCategoryGap="20%">
              {axes}
              {visibleSeries.map((s) => (
                <Bar key={s.key} dataKey={s.dataKey} name={s.label} fill={s.color} radius={[3, 3, 0, 0]} isAnimationActive={false} />
              ))}
            </BarChart>
          ) : (
            <LineChart {...common}>
              {axes}
              {visibleSeries.map((s) => (
                <Line key={s.key} dataKey={s.dataKey} name={s.label} stroke={s.color} strokeWidth={2} dot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-2">
        <div className="inline-flex rounded-lg bg-[var(--muted)] p-0.5" role="group" aria-label={t('analyst.chart.view')}>
          {(['bar', 'line'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={cn(
                'min-h-8 rounded-md px-2.5 text-xs font-medium',
                kind === k ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)]'
              )}
            >
              {t(k === 'bar' ? 'analyst.chart.bars' : 'analyst.chart.lines')}
            </button>
          ))}
        </div>
        {zoomable &&
          (from > 0 || to < last ? (
            <div className="flex items-center gap-2 text-[11px] text-[var(--muted-foreground)]">
              <span role="status" data-testid="chart-zoom">{t('analyst.chart.zoomed', { from: chart.categories[from], to: chart.categories[to] })}</span>
              <button
                type="button"
                onClick={() => setRange([0, last])}
                className="min-h-8 rounded-md border border-[var(--border)] px-2.5 text-xs text-[var(--foreground)]"
              >
                {t('analyst.chart.resetZoom')}
              </button>
            </div>
          ) : (
            <span className="text-[11px] text-[var(--muted-foreground)]">{t('analyst.chart.zoomHint')}</span>
          ))}
      </div>
    </div>
  )
}
