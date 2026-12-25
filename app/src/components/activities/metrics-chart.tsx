'use client'

import { useId, useMemo, useState, useSyncExternalStore } from 'react'
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  ReferenceLine,
  ReferenceDot,
} from 'recharts'
import { formatDuration, formatPace } from '@/lib/utils'
import { useChartTooltipDismiss } from '@/hooks/use-chart-tooltip-dismiss'
import { useT } from '@/lib/i18n/client'
import { PACE_FILTER_STEP_S, applyPaceLimit, hiddenShare, paceFilterBounds } from '@/lib/activities/pace-filter'
import { chartPlayhead, type PlayheadStore } from '../map/chart-playhead'

const PLAYHEAD_COLOR = '#2563eb'
const noPlayhead = () => null
const noSubscribe = () => () => {}

interface StreamPoint {
  t: number
  v: number | [number, number]
}

interface MetricsChartProps {
  title: string
  points: StreamPoint[]
  color: string
  /** How to render the Y value in tooltip/axis */
  kind: 'hr' | 'pace' | 'cadence' | 'altitude' | 'power'
  unit?: string
  /** Shared playback playhead (stream seconds). Omit for a plain chart. */
  playhead?: PlayheadStore
}

export function MetricsChart({ title, points, color, kind, unit, playhead }: MetricsChartProps) {
  // Memoized: a playhead tick (about 10 Hz) must not rebuild the dataset.
  const data = useMemo(() => {
    // Downsample to ~300 points max for performance
    const step = Math.max(1, Math.floor(points.length / 300))
    return points.flatMap((p, i) => (i % step === 0 && typeof p.v === 'number' ? [{ t: p.t, v: p.v }] : []))
  }, [points])
  const t = useT()
  const sliderId = useId()
  const noteId = useId()
  const { ref: tipRef, tooltipActive, handlers: tipHandlers } = useChartTooltipDismiss()
  // Pace only: "hide paces slower than". null = no limit (the slider's last stop).
  const [paceLimit, setPaceLimit] = useState<number | null>(null)
  const values = useMemo(() => data.map((d) => d.v), [data])
  const bounds = useMemo(() => (kind === 'pace' ? paceFilterBounds(values) : null), [kind, values])
  const limit = bounds && paceLimit != null ? Math.min(Math.max(paceLimit, bounds.min), bounds.max) : null
  const shown = useMemo(() => applyPaceLimit(data, limit), [data, limit])
  const hidden = hiddenShare(values, limit)
  const playheadT = useSyncExternalStore(playhead?.subscribe ?? noSubscribe, playhead?.get ?? noPlayhead, noPlayhead)
  const cursor = useMemo(() => chartPlayhead(data, playheadT), [data, playheadT])

  if (!points.length) return null

  const formatY = (v: number) => {
    if (kind === 'pace') return formatPace(v).replace(' /km', '')
    return `${v}${unit ? unit : ''}`
  }

  const rounded = cursor ? Math.round(cursor.v) : null
  const cursorText =
    rounded === null
      ? null
      : kind === 'hr'
        ? `${rounded} bpm`
        : kind === 'cadence'
          ? `${rounded} spm`
          : formatY(rounded)

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium text-[var(--foreground)]">{title}</p>
        {cursorText && (
          <p className="text-sm font-semibold tabular-nums" style={{ color: PLAYHEAD_COLOR }} data-testid="chart-playhead-value">
            {cursorText}
          </p>
        )}
      </div>
      <div ref={tipRef} {...tipHandlers}>
      <ResponsiveContainer width="100%" height={160}>
        <LineChart data={shown} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.4} />
          <XAxis
            dataKey="t"
            type="number"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(t) => formatDuration(t)}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            minTickGap={40}
          />
          <YAxis
            tickFormatter={formatY}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            width={44}
            reversed={kind === 'pace'}
            domain={['auto', 'auto']}
          />
          <Tooltip
            active={tooltipActive}
            labelFormatter={(t) => `@ ${formatDuration(Number(t))}`}
            formatter={(v) => [formatY(Number(v)), title]}
            contentStyle={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              fontSize: 12,
            }}
          />
          {cursor && (
            <ReferenceLine
              x={cursor.t}
              stroke={PLAYHEAD_COLOR}
              strokeWidth={2}
              className="chart-playhead"
              ifOverflow="visible"
            />
          )}
          {cursor && (limit == null || cursor.v <= limit) && <ReferenceDot x={cursor.t} y={cursor.v} r={4} fill={PLAYHEAD_COLOR} stroke="#ffffff" strokeWidth={2} />}
          <Line
            type="monotone"
            dataKey="v"
            stroke={color}
            strokeWidth={2}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
      </div>
      {bounds && (
        <div className="mt-2 space-y-1" data-testid="pace-filter">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor={sliderId} className="text-xs font-medium text-[var(--foreground)]">
              {t('act.paceFilter.label')}
            </label>
            <span className="text-xs font-semibold tabular-nums text-[var(--foreground)]" aria-hidden>
              {limit == null ? t('act.paceFilter.none') : formatPace(limit)}
            </span>
          </div>
          {/* Horizontal, under the chart: a vertical slider would be only 160 px tall and a vertical
              drag on a phone scrolls the page. The last stop means "no limit". */}
          <input
            id={sliderId}
            type="range"
            min={bounds.min}
            max={bounds.max + PACE_FILTER_STEP_S}
            step={PACE_FILTER_STEP_S}
            value={limit ?? bounds.max + PACE_FILTER_STEP_S}
            onChange={(e) => {
              const v = Number(e.target.value)
              setPaceLimit(v > bounds.max ? null : v)
            }}
            aria-valuetext={limit == null ? t('act.paceFilter.none') : formatPace(limit)}
            aria-describedby={noteId}
            className="h-11 w-full cursor-pointer accent-[var(--primary)]"
          />
          <p id={noteId} className="text-xs text-[var(--muted-foreground)]" aria-live="polite">
            {limit == null
              ? t('act.paceFilter.help')
              : t('act.paceFilter.hidden', { pace: formatPace(limit), share: hidden })}
          </p>
        </div>
      )}
    </div>
  )
}
