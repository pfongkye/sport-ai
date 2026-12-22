'use client'

import { useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { IntakeVsTarget } from '@/lib/nutrition/service'
import type { NutritionLog } from '@/types/database'
import { ringFraction } from './ui-state'

const ROWS = [
  { key: 'kcal', name: 'nutrition.macro.kcal', unit: 'nutrition.unit.kcal', color: 'var(--primary)' },
  { key: 'protein_g', name: 'nutrition.macro.protein', unit: 'nutrition.unit.g', color: '#f43f5e' },
  { key: 'carbs_g', name: 'nutrition.macro.carbs', unit: 'nutrition.unit.g', color: '#f59e0b' },
  { key: 'fat_g', name: 'nutrition.macro.fat', unit: 'nutrition.unit.g', color: '#0ea5e9' },
] as const

type Progress = Pick<IntakeVsTarget, 'target' | 'intake' | 'remaining'>

/** Eaten versus the day's target for calories and the three macros, with what is left. */
export function IntakeProgress({ progress }: { progress: Progress }) {
  const t = useT()
  return (
    <div className="space-y-2" data-testid="intake-progress">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        {t('nutrition.log.intakeTitle')}
      </h3>
      <ul className="space-y-2">
        {ROWS.map((r) => {
          const eaten = Math.round(progress.intake[r.key])
          const goal = Math.round(progress.target[r.key])
          const left = Math.round(progress.remaining[r.key])
          const unit = t(r.unit)
          return (
            <li
              key={r.key}
              data-testid={`intake-${r.key}`}
              aria-label={t('nutrition.log.intakeLabel', {
                name: t(r.name),
                value: `${eaten} ${unit}`,
                target: `${goal} ${unit}`,
              })}
            >
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--foreground)]">{t(r.name)}</span>
                <span className="text-[var(--muted-foreground)]">
                  {eaten} / {goal} {unit} ·{' '}
                  <span data-testid={`remaining-${r.key}`}>
                    {left >= 0
                      ? t('nutrition.log.remaining', { value: `${left} ${unit}` })
                      : t('nutrition.log.over', { value: `${-left} ${unit}` })}
                  </span>
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-[var(--border)]" aria-hidden>
                <div
                  className="h-full rounded-full"
                  style={{ width: `${Math.round(ringFraction(eaten, goal) * 100)}%`, background: r.color }}
                />
              </div>
            </li>
          )
        })}
      </ul>
      {progress.intake.unmatched > 0 && (
        <p className="text-xs text-[var(--muted-foreground)]">
          {t('nutrition.log.unmatchedNote', { n: progress.intake.unmatched })}
        </p>
      )}
    </div>
  )
}

/** Today's confirmed meals with a delete button each. */
export function LoggedMeals({
  logs,
  deletingId,
  onDelete,
}: {
  logs: NutritionLog[]
  deletingId: string | null
  onDelete: (id: string) => void
}) {
  const t = useT()
  if (logs.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--border)] p-4 text-center" data-testid="log-empty">
        <p className="font-semibold text-[var(--foreground)]">{t('nutrition.log.empty')}</p>
        <p className="mt-1 text-xs text-[var(--muted-foreground)]">{t('nutrition.log.emptyHelp')}</p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        {t('nutrition.log.listTitle')}
      </h3>
      <ul className="space-y-2" data-testid="logged-meals">
        {logs.map((l) => {
          const items = Array.isArray(l.items) ? (l.items as Array<{ name: string; label?: string }>) : []
          const label = l.meal_type
            ? t(`nutrition.log.mealType.${l.meal_type}` as DictKey)
            : t('nutrition.log.mealFallback')
          const kcal = Math.round(Number((l.macros as { kcal?: number } | null)?.kcal) || 0)
          return (
            <li
              key={l.id}
              className="flex items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-[var(--foreground)]">
                  {label} · {kcal} {t('nutrition.unit.kcal')}
                </p>
                <p className="truncate text-xs text-[var(--muted-foreground)]">
                  {items.map((i) => i.label ?? i.name).join(', ')}
                </p>
              </div>
              <button
                type="button"
                disabled={deletingId === l.id}
                aria-label={t('nutrition.log.delete', { name: label })}
                onClick={() => onDelete(l.id)}
                className="flex size-10 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50"
              >
                <span aria-hidden>🗑</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
