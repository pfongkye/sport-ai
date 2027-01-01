import type { PopulationWeightEstimate } from '@/lib/athlete/population-weight'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { Locale } from '@/lib/i18n/locales'
import type { TFunction } from '@/lib/i18n/translate'
import { formatAmount, formatRange } from './format'

/** "79.6 kg" or "70–70.8 kg". */
export function estimateWeightText(est: PopulationWeightEstimate, t: TFunction, locale: Locale): string {
  const r = est.rangeKg
  return r.min === r.max
    ? t('nutrition.targets.weightValue', { kg: formatAmount(r.min, locale) })
    : t('nutrition.targets.rangeKg', { range: formatRange(r, locale) })
}

/** Where the estimate comes from, and that it is not the athlete's weight. */
export function estimateBodyText(est: PopulationWeightEstimate, t: TFunction, locale: Locale): string {
  const group =
    est.ageGroup.max === null
      ? t('nutrition.targets.ageGroupOpen', { min: est.ageGroup.min })
      : t('nutrition.targets.ageGroup', { min: est.ageGroup.min, max: est.ageGroup.max })
  return t('nutrition.targets.estimateBody', {
    weight: estimateWeightText(est, t, locale),
    population: t(`nutrition.targets.population.${est.dataset}` as DictKey),
    basis: t(`nutrition.targets.basis.${est.sexBasis}` as DictKey, { group }),
    survey: t(`nutrition.targets.survey.${est.dataset}` as DictKey),
  })
}
