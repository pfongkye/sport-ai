'use client'

import { RecommendationNote } from '@/components/athlete/recommendation-note'
import { useLocale, useT } from '@/lib/i18n/client'
import { formatAmount, formatRange } from '@/lib/nutrition/format'
import type { HydrationGuidance } from '@/lib/nutrition/hydration'
import { SETTINGS_WEIGHT_HREF } from './targets-card'
import Link from 'next/link'

/** Typical hydration ranges (Req 3.5). Millilitres appear only when the weight is known. */
export function HydrationGuide({ hydration }: { hydration: HydrationGuidance }) {
  const t = useT()
  const locale = useLocale()
  return (
    <section className="space-y-2 rounded-lg border border-[var(--border)] p-4" aria-labelledby="nutrition-hydration-title" data-testid="hydration-guide">
      <h2 id="nutrition-hydration-title" className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        {t('nutrition.hydration.title')}
      </h2>
      <p className="text-xs text-[var(--muted-foreground)]">{t('nutrition.hydration.intro')}</p>
      <ul className="list-disc space-y-1 pl-4 text-sm text-[var(--foreground)]">
        <li data-testid="hydration-during">
          {t('nutrition.hydration.during', {
            pct: hydration.maxBodyWeightLossPct,
            range: formatRange(hydration.intakeLitresPerHour, locale),
          })}
        </li>
        <li data-testid="hydration-before">
          {t('nutrition.hydration.before', {
            hours: formatRange(hydration.beforeWindowHours, locale),
            perKg: formatRange(hydration.beforeMlPerKg, locale),
          })}{' '}
          {hydration.beforeMl && hydration.weightKg !== null ? (
            <span data-testid="hydration-before-ml">
              {t('nutrition.hydration.beforeMl', {
                ml: formatRange(hydration.beforeMl, locale, true),
                kg: formatAmount(hydration.weightKg, locale),
              })}
            </span>
          ) : (
            <Link href={SETTINGS_WEIGHT_HREF} className="text-[var(--primary)] underline underline-offset-2">
              {t('nutrition.hydration.beforeNoWeight')}
            </Link>
          )}
        </li>
        <li data-testid="hydration-after">
          {t('nutrition.hydration.after', { range: formatRange(hydration.afterPctOfDeficit, locale) })}
        </li>
      </ul>
      <p className="text-sm font-medium text-[var(--foreground)]" data-testid="hydration-limit">
        {t('nutrition.hydration.limit')}
      </p>
      <div>
        <h3 className="text-sm font-semibold text-[var(--foreground)]">{t('nutrition.hydration.sweatTitle')}</h3>
        <p className="text-xs text-[var(--muted-foreground)]">{t('nutrition.hydration.sweat')}</p>
      </div>
      <p className="text-xs text-[var(--muted-foreground)]">{t('nutrition.hydration.source')}</p>
      <RecommendationNote locale={locale} />
    </section>
  )
}
