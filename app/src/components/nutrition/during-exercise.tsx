'use client'

import { useLocale, useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import { RecommendationNote } from '@/components/athlete/recommendation-note'
import type { SessionFuel } from '@/lib/nutrition/service'

function duration(t: ReturnType<typeof useT>, minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? t('nutrition.during.durationH', { h }) : t('nutrition.during.durationHM', { h, m })
}

/**
 * Carbohydrate per hour for today's planned endurance sessions over 60 min (ACSM/AND/DC 2016,
 * Table 2). Typical ranges with their source, not orders.
 */
export function DuringExercise({ sessions }: { sessions: SessionFuel[] }) {
  const t = useT()
  const locale = useLocale()
  if (sessions.length === 0) return null
  return (
    <section className="space-y-2" aria-labelledby="nutrition-during-title" data-testid="during-exercise">
      <h2 id="nutrition-during-title" className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        {t('nutrition.during.title')}
      </h2>
      <ul className="space-y-2">
        {sessions.map((s) => (
          <li key={s.sessionId} data-testid="during-session" data-band={s.carbs.band} className="rounded-lg border border-[var(--border)] px-3 py-2">
            <p className="text-sm font-medium text-[var(--foreground)]">
              {t('nutrition.during.session', {
                sport: t(`sport.${s.sportType}` as DictKey),
                duration: duration(t, s.minutes),
              })}
            </p>
            <p className="text-xs text-[var(--muted-foreground)]">
              {t(`nutrition.during.band.${s.carbs.band}` as DictKey)}
            </p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-[var(--muted-foreground)]">{t('nutrition.during.practice')}</p>
      <p className="text-xs text-[var(--muted-foreground)]">{t('nutrition.during.source')}</p>
      <RecommendationNote locale={locale} />
    </section>
  )
}
