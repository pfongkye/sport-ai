'use client'

import { useT } from '@/lib/i18n/client'
import type { RecipeMacros } from '@/lib/nutrition/types'
import { ringFraction } from './ui-state'

const RINGS = [
  { key: 'kcal', name: 'nutrition.macro.kcal', unit: 'nutrition.unit.kcal', color: 'var(--primary)' },
  { key: 'protein_g', name: 'nutrition.macro.protein', unit: 'nutrition.unit.g', color: '#f43f5e' },
  { key: 'carbs_g', name: 'nutrition.macro.carbs', unit: 'nutrition.unit.g', color: '#f59e0b' },
  { key: 'fat_g', name: 'nutrition.macro.fat', unit: 'nutrition.unit.g', color: '#0ea5e9' },
] as const

const R = 26
const C = 2 * Math.PI * R

/** Four rings: how much of the daily target today's picks cover. */
export function MacroRings({ planned, target }: { planned: RecipeMacros; target: RecipeMacros }) {
  const t = useT()
  return (
    <ul className="grid grid-cols-4 gap-2" aria-label={t('nutrition.plannedVsTarget')}>
      {RINGS.map((r) => {
        const value = Math.round(planned[r.key])
        const goal = Math.round(target[r.key])
        const frac = ringFraction(value, goal)
        const unit = t(r.unit)
        return (
          <li
            key={r.key}
            className="flex min-w-0 flex-col items-center gap-1"
            aria-label={t('nutrition.ringLabel', {
              name: t(r.name),
              value: `${value} ${unit}`,
              target: `${goal} ${unit}`,
            })}
          >
            <svg viewBox="0 0 64 64" className="h-14 w-14 -rotate-90" aria-hidden>
              <circle cx="32" cy="32" r={R} fill="none" stroke="var(--border)" strokeWidth="6" />
              <circle
                cx="32"
                cy="32"
                r={R}
                fill="none"
                stroke={r.color}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={C}
                strokeDashoffset={C * (1 - frac)}
              />
            </svg>
            <span className="text-xs font-semibold text-[var(--foreground)]">
              {value}
              <span className="font-normal text-[var(--muted-foreground)]"> / {goal}</span>
            </span>
            <span className="max-w-full truncate text-[11px] text-[var(--muted-foreground)]">{t(r.name)}</span>
          </li>
        )
      })}
    </ul>
  )
}
