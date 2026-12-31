import { cn } from '@/lib/utils'
import { makeT } from '@/lib/i18n/translate'
import type { Locale } from '@/lib/i18n/locales'

/**
 * The Req 9.2 sentence. Shown beside every computed value (HR zones, energy, macros, hydration,
 * race times). Plain text, no hooks: renders on the server or inside a client component.
 */
export function RecommendationNote({ locale, className }: { locale: Locale; className?: string }) {
  const t = makeT(locale)
  return (
    <p className={cn('text-xs leading-snug text-[var(--muted-foreground)]', className)}>
      {t('athleteValues.recommendationNote')}
    </p>
  )
}
