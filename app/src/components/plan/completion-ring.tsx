import { useT } from '@/lib/i18n/client'
import { completionColor } from './plan-format'

const SIZE = 44
const STROKE = 4
const RADIUS = (SIZE - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** Circular progress with the completion percentage in the middle. The arc is capped at a full circle above 100%. */
export function CompletionRing({ percent, className }: { percent: number; className?: string }) {
  const t = useT()
  const shown = Math.min(Math.max(percent, 0), 100)
  const color = completionColor(percent)
  return (
    <svg
      role="img"
      aria-label={t('plan.completionAria', { percent })}
      data-testid="completion-ring"
      data-percent={percent}
      width={SIZE}
      height={SIZE}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={className}
    >
      <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke="var(--border)" strokeWidth={STROKE} />
      <circle
        cx={SIZE / 2}
        cy={SIZE / 2}
        r={RADIUS}
        fill="none"
        stroke={color}
        strokeWidth={STROKE}
        strokeLinecap={shown >= 100 ? 'butt' : 'round'}
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - shown / 100)}
        transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
        data-testid="completion-ring-arc"
      />
      <text
        x="50%"
        y="50%"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={percent >= 100 ? 11 : 12}
        fontWeight={600}
        fill="var(--foreground)"
      >
        {percent}%
      </text>
    </svg>
  )
}
