import type { AthleteMetricSource } from '@/types/database'
import type { EstimateMeta, FormulaId } from '@/lib/athlete/formulas'
import { cn, formatDate } from '@/lib/utils'
import { makeT } from '@/lib/i18n/translate'
import type { Locale } from '@/lib/i18n/locales'

/** A value computed by a published formula. Only this kind is labelled an estimate (Req 9.3). */
export type EstimateValueSource = Pick<EstimateMeta<unknown>, 'kind' | 'formula'> & {
  /** When present, the formula name is shown translated; otherwise `formula` (English) is shown. */
  formulaId?: FormulaId
}

/** A value the athlete stored, with where it came from and when (Req 2.3). Never labelled an estimate. */
export interface StoredValueSource {
  kind: 'athlete_entered'
  source: AthleteMetricSource
  /** `YYYY-MM-DD` or an ISO timestamp. */
  date: string
}

export type ValueSource = EstimateValueSource | StoredValueSource

/**
 * Says where a number comes from: "Estimate: <formula name>" for a formula result, or
 * "<source> on <date>" for a stored value. The wording follows `kind`, so an estimate cannot be
 * shown as the athlete's value or the reverse. Text only (no colour cue), no hooks.
 */
export function ValueSourceLabel({
  value,
  locale,
  className,
}: {
  value: ValueSource
  locale: Locale
  className?: string
}) {
  const t = makeT(locale)
  const text =
    value.kind === 'estimate'
      ? t('athleteValues.estimate', {
          formula: value.formulaId ? t(`athleteValues.formula.${value.formulaId}`) : value.formula,
        })
      : t('athleteValues.sourceOn', {
          source: t(`athleteValues.source.${value.source}`),
          // UTC so a date-only value does not shift a day in a western time zone.
          date: formatDate(value.date, 'short', 'UTC', locale),
        })
  return <span className={cn('text-xs text-[var(--muted-foreground)]', className)}>{text}</span>
}
