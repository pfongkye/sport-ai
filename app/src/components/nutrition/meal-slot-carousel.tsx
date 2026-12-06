'use client'

import { useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { RecipeCard } from '@/lib/nutrition/cards'
import type { RecipeMacros, RecipeMealSlot } from '@/lib/nutrition/types'
import { LikeButton } from './like-button'
import { RecipeArt } from './recipe-art'

export interface SlotEntry {
  slot: RecipeMealSlot
  target: RecipeMacros
  card: RecipeCard | null
}

/** Horizontal scroll-snap row of one recipe card per meal slot. */
export function MealSlotCarousel({
  entries,
  liked,
  onOpen,
  onToggleLike,
}: {
  entries: SlotEntry[]
  liked: ReadonlySet<string>
  onOpen: (id: string) => void
  onToggleLike: (id: string, want: boolean) => void
}) {
  const t = useT()
  return (
    <section aria-label={t('nutrition.mealSlots')} className="min-w-0">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        {t('nutrition.mealSlots')}
      </h2>
      <ul
        data-testid="meal-carousel"
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6"
      >
        {entries.map((e) => (
          <li
            key={e.slot}
            data-testid={`slot-${e.slot}`}
            className="w-[78%] max-w-xs shrink-0 snap-center overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-sm"
          >
            <p className="px-3 pt-3 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
              {t(`nutrition.slot.${e.slot}` as DictKey)}
            </p>
            {e.card ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => onOpen(e.card!.id)}
                  aria-label={t('nutrition.openRecipe', { title: e.card.title })}
                  className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <RecipeArt slot={e.slot} emoji={e.card.emoji} className="mt-2 h-32 w-full" />
                  <div className="space-y-1.5 p-3">
                    <p className="line-clamp-2 text-sm font-semibold text-[var(--foreground)]">{e.card.title}</p>
                    <p className="text-xs text-[var(--muted-foreground)]">
                      {Math.round(e.card.macros.kcal)} {t('nutrition.unit.kcal')} · P {Math.round(e.card.macros.protein_g)}
                      {t('nutrition.unit.g')} · C {Math.round(e.card.macros.carbs_g)}
                      {t('nutrition.unit.g')} · F {Math.round(e.card.macros.fat_g)}
                      {t('nutrition.unit.g')}
                    </p>
                    <p className="text-xs text-[var(--foreground)]" data-testid="why-line">
                      <span className="font-semibold">{t('nutrition.why')}: </span>
                      {e.card.why}
                    </p>
                  </div>
                </button>
                <LikeButton
                  title={e.card.title}
                  liked={liked.has(e.card.id)}
                  onToggle={() => onToggleLike(e.card!.id, !liked.has(e.card!.id))}
                  className="absolute right-2 top-4"
                />
              </div>
            ) : (
              <p className="p-3 text-sm text-[var(--muted-foreground)]">{t('nutrition.noRecipe')}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
