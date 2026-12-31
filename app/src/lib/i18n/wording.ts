import type { Locale } from './locales'

/**
 * Phrases the UI must not use for computed values (spec athlete-profile-body-map, Req 9.1).
 * Use "suggested", "typical range" and "estimate" instead. Lowercase; matched case-insensitively.
 */
export const BANNED_PHRASES: Record<Locale, readonly string[]> = {
  en: ['you must', 'your target', 'must eat', 'must drink'],
  fr: ['vous devez', 'tu dois', 'votre objectif est', 'ton objectif est'],
}

/** Banned phrases found in `text`, in list order. Curly apostrophes count as straight ones. */
export function findBannedPhrases(text: string, locale: Locale): string[] {
  const haystack = text.toLowerCase().replace(/’/g, "'")
  return BANNED_PHRASES[locale].filter((p) => haystack.includes(p))
}
