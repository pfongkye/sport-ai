import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { TFunction } from '@/lib/i18n/translate'
import type { RecipeCard } from '@/lib/nutrition/cards'

/**
 * The "why this" sentence in the user's language, built from the card's structured reason.
 * Mirrors `whyLine` (English, used by the coach). Falls back to the English `why` for cards
 * without `whyParts`.
 */
export function localizeWhy(t: TFunction, card: Pick<RecipeCard, 'why' | 'whyParts'>): string {
  const p = card.whyParts
  if (!p) return card.why
  const parts = [
    t('nutrition.why.base', {
      slot: t(`nutrition.why.slot.${p.slot}` as DictKey),
      day: t(`nutrition.why.day.${p.dayType}` as DictKey),
    }),
  ]
  if (p.liked) parts.push(t('nutrition.why.liked'))
  else if (p.likes > 0) {
    parts.push(p.likes === 1 ? t('nutrition.why.likedByOne') : t('nutrition.why.likedByMany', { count: p.likes }))
  }
  if (p.exploratory) parts.push(t('nutrition.why.exploratory'))
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
