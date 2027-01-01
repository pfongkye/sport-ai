'use client'

import Link from 'next/link'
import { useLocale, useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { DailyTargets } from '@/lib/nutrition/day-type'
import { estimateBodyText, estimateWeightText } from '@/lib/nutrition/estimate-text'
import { formatAmount, formatRange } from '@/lib/nutrition/format'
import type { RecipeMacros } from '@/lib/nutrition/types'
import { RangeBar } from './range-bar'
import { formatNumber } from '@/lib/utils'

export const SETTINGS_WEIGHT_HREF = '/settings#athlete-parameters-title'

/** Shown wherever grams would need a weight the athlete has not entered. */
export function WeightPrompt({
  message,
  title,
  testId = 'no-weight-prompt',
}: {
  message: string
  title?: string
  testId?: string
}) {
  const t = useT()
  return (
    <div className="rounded-lg border border-dashed border-[var(--border)] p-3" data-testid={testId}>
      <p className="text-sm font-semibold text-[var(--foreground)]">{title ?? t('nutrition.targets.noWeightTitle')}</p>
      <p className="mt-1 text-xs text-[var(--muted-foreground)]">{message}</p>
      <Link
        href={SETTINGS_WEIGHT_HREF}
        className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-[var(--primary)] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
      >
        {t('nutrition.targets.noWeightLink')}
      </Link>
    </div>
  )
}

const COLORS = { protein: '#f43f5e', carbs: '#f59e0b' }

/**
 * Suggested daily ranges for the day type (Req 3.3, 3.6, 9). Every figure is a range. Grams appear
 * only when the weight is known. The formula, inputs and source are in a disclosure.
 */
export function TargetsCard({ daily, planned }: { daily: DailyTargets; planned: RecipeMacros }) {
  const t = useT()
  const locale = useLocale()
  const known = daily.weightKg !== null
  const est = daily.weightBasis === 'estimate' ? daily.weightEstimate : null
  const fatShare = planned.kcal > 0 ? Math.round(((planned.fat_g * 9) / planned.kcal) * 100) : null

  const macro = (key: 'carbs' | 'protein') => {
    const r = daily[key]
    const perKg = t('nutrition.targets.rangeGKg', { range: formatRange(r.perKg, locale) })
    const value = key === 'carbs' ? planned.carbs_g : planned.protein_g
    return (
      <li key={key} data-testid={`target-${key}`} className="min-w-0">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium text-[var(--foreground)]">{t(`nutrition.macro.${key}` as DictKey)}</span>
          <span className="text-right text-xs text-[var(--muted-foreground)]">
            {r.grams
              ? t('nutrition.targets.perDay', {
                  grams: t('nutrition.targets.rangeG', { range: formatRange(r.grams, locale, true) }),
                  perKg,
                })
              : t('nutrition.targets.perDayNoWeight', { perKg })}
          </span>
        </div>
        {r.grams && (
          <>
            <RangeBar range={r.grams} value={value} color={COLORS[key]} />
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {t('nutrition.targets.picks', { value: `${formatAmount(Math.round(value), locale)} g` })}
            </p>
          </>
        )}
      </li>
    )
  }

  const loadLabel = t(`nutrition.targets.load.${daily.load}` as DictKey)
  return (
    <section className="space-y-3" aria-labelledby="nutrition-targets-title" data-testid="nutrition-targets">
      <div>
        <h2 id="nutrition-targets-title" className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
          {t('nutrition.targets.title')}
        </h2>
        <p className="mt-1 text-xs text-[var(--muted-foreground)]">{t('nutrition.targets.subtitle')}</p>
      </div>

      {!known && !est && <WeightPrompt message={t('nutrition.targets.noWeightHelp')} />}
      {est && (
        <WeightPrompt
          testId="weight-estimate"
          title={t('nutrition.targets.estimateTitle')}
          message={estimateBodyText(est, t, locale)}
        />
      )}

      <ul className="space-y-3">
        {macro('carbs')}
        {macro('protein')}
        <li data-testid="target-fat" className="min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium text-[var(--foreground)]">{t('nutrition.macro.fat')}</span>
            <span className="text-right text-xs text-[var(--muted-foreground)]">
              {t('nutrition.targets.fatRow', {
                pct: t('nutrition.targets.rangePct', { range: formatRange(daily.fatPctOfEnergy, locale) }),
              })}
            </span>
          </div>
          {(known || est) && fatShare !== null && (
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {t('nutrition.targets.picksFat', { pct: t('nutrition.targets.rangePct', { range: String(fatShare) }) })}
            </p>
          )}
        </li>
      </ul>

      <details className="rounded-lg border border-[var(--border)] px-3 py-1" data-testid="targets-source">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-[var(--primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]">
          {t('nutrition.targets.howTitle')}
        </summary>
        <div className="space-y-2 pb-3 text-xs text-[var(--muted-foreground)]">
          <p className="font-medium text-[var(--foreground)]">
            {t('athleteValues.estimate', { formula: t(`athleteValues.formula.${daily.formulaId}` as DictKey) })}
          </p>
          <p>
            {t('nutrition.targets.howInputs', {
              dayType: t(`nutrition.dayType.${daily.dayType}` as DictKey),
              load: loadLabel,
              weight: known
                ? t('nutrition.targets.weightValue', { kg: formatAmount(daily.weightKg!, locale) })
                : est
                  ? t('nutrition.targets.weightEstimated', { kg: estimateWeightText(est, t, locale) })
                  : t('nutrition.targets.weightUnknown'),
            })}
          </p>
          {est && (
            <p data-testid="targets-estimate-method">
              {t('nutrition.targets.howEstimate', {
                bmi: est.bmi.min === est.bmi.max ? formatAmount(est.bmi.min, locale) : formatRange(est.bmi, locale),
                height: formatNumber(est.heightCm / 100, 2, locale),
              })}
            </p>
          )}
          <p>{t('nutrition.targets.howMapping')}</p>
          <p>{t('nutrition.targets.howCarbs', { range: formatRange(daily.carbs.perKg, locale), load: loadLabel })}</p>
          <p>{t('nutrition.targets.howProtein', { range: formatRange(daily.protein.perKg, locale) })}</p>
          <p>
            {t('nutrition.targets.howFat', {
              range: t('nutrition.targets.rangePct', { range: formatRange(daily.fatPctOfEnergy, locale) }),
            })}
          </p>
          <p>{t('nutrition.targets.howLimits')}</p>
          <p className="break-words">{t('nutrition.targets.howSource', { source: daily.source })}</p>
          {est && <p className="break-words">{t('nutrition.targets.howEstimateSource', { source: est.source })}</p>}
        </div>
      </details>
    </section>
  )
}
