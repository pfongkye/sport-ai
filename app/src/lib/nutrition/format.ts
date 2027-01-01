import type { NumberRange } from '@/lib/athlete/formulas'
import type { Locale } from '@/lib/i18n/locales'
import { formatNumber } from '@/lib/utils'

/** `1.2` or `350`: whole numbers without decimals, otherwise one decimal, in the locale's format. */
export function formatAmount(n: number, locale: Locale): string {
  const whole = Math.abs(n - Math.round(n)) < 0.05
  return formatNumber(whole ? Math.round(n) : n, whole ? 0 : 1, locale)
}

/** `min–max` with an en dash. */
export function formatRange(r: NumberRange, locale: Locale, round = false): string {
  const f = (n: number) => formatAmount(round ? Math.round(n) : n, locale)
  return `${f(r.min)}–${f(r.max)}`
}
