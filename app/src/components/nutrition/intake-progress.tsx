'use client'

import Link from 'next/link'
import { useLocale, useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import { formatAmount, formatRange } from '@/lib/nutrition/format'
import type { IntakeVsTarget, RangePosition } from '@/lib/nutrition/service'
import type { NutritionLog } from '@/types/database'
import { RangeBar } from './range-bar'
import { SETTINGS_WEIGHT_HREF } from './targets-card'

type Progress = Pick<IntakeVsTarget, 'daily' | 'intake' | 'position' | 'fatPctOfIntakeEnergy'>

/**
 * Eaten versus the day's suggested ranges. Carbs and protein are compared in grams when the weight
 * is known, and shown against the g/kg range otherwise. Calories have no target, so only the
 * amount eaten is shown (Req 3.6: no single exact figure).
 */
export function IntakeProgress({ progress }: { progress: Progress }) {
  const t = useT()
  const locale = useLocale()
  const g = (n: number) => `${formatAmount(Math.round(n), locale)} ${t('nutrition.unit.g')}`
  const posText = (p: RangePosition) =>
    p.state === 'within'
      ? t('nutrition.log.pos.within')
      : t(p.state === 'below' ? 'nutrition.log.pos.below' : 'nutrition.log.pos.above', {
          value: g(p.state === 'below' ? p.toMinG : p.overMaxG),
        })
  const rows = [
    { key: 'protein', color: '#f43f5e' },
    { key: 'carbs', color: '#f59e0b' },
  ] as const
  return (
    <div className="space-y-2" data-testid="intake-progress">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        {t('nutrition.log.intakeTitle')}
      </h3>
      <ul className="space-y-3">
        <li data-testid="intake-kcal" className="flex items-baseline justify-between gap-2 text-xs">
          <span className="font-medium text-[var(--foreground)]">{t('nutrition.macro.kcal')}</span>
          <span className="text-[var(--muted-foreground)]">
            {Math.round(progress.intake.kcal)} {t('nutrition.unit.kcal')}
          </span>
        </li>
        {rows.map((r) => {
          const range = progress.daily[r.key]
          const eaten = r.key === 'protein' ? progress.intake.protein_g : progress.intake.carbs_g
          const pos = progress.position[r.key]
          const name = t(`nutrition.macro.${r.key}` as DictKey)
          return (
            <li key={r.key} data-testid={`intake-${r.key}`} className="min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                <span className="font-medium text-[var(--foreground)]">{name}</span>
                <span className="text-[var(--muted-foreground)]">
                  {t('nutrition.log.intakeRow', {
                    eaten: g(eaten),
                    range: range.grams
                      ? t('nutrition.targets.rangeG', { range: formatRange(range.grams, locale, true) })
                      : t('nutrition.targets.rangeGKg', { range: formatRange(range.perKg, locale) }),
                  })}
                </span>
              </div>
              {range.grams && pos && (
                <>
                  <RangeBar range={range.grams} value={eaten} color={r.color} />
                  <p className="mt-1 text-xs text-[var(--muted-foreground)]" data-testid={`position-${r.key}`}>
                    {posText(pos)}
                  </p>
                </>
              )}
            </li>
          )
        })}
        <li data-testid="intake-fat" className="min-w-0 text-xs">
          <span className="font-medium text-[var(--foreground)]">{t('nutrition.macro.fat')}</span>
          <p className="text-[var(--muted-foreground)]">
            {progress.fatPctOfIntakeEnergy === null
              ? t('nutrition.targets.fatRow', {
                  pct: t('nutrition.targets.rangePct', { range: formatRange(progress.daily.fatPctOfEnergy, locale) }),
                })
              : t('nutrition.log.fatShare', {
                  pct: t('nutrition.targets.rangePct', { range: formatAmount(progress.fatPctOfIntakeEnergy, locale) }),
                  range: t('nutrition.targets.rangePct', { range: formatRange(progress.daily.fatPctOfEnergy, locale) }),
                })}
          </p>
        </li>
      </ul>
      {progress.daily.weightKg === null && (
        <p className="text-xs text-[var(--muted-foreground)]" data-testid="intake-no-weight">
          {progress.daily.weightBasis === 'estimate'
            ? t('nutrition.log.intakeEstimateHelp')
            : t('nutrition.log.intakeWeightHelp')}{' '}
          <Link href={SETTINGS_WEIGHT_HREF} className="font-medium text-[var(--primary)] underline underline-offset-2">
            {t('nutrition.targets.noWeightLink')}
          </Link>
        </p>
      )}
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
