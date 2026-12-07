'use client'

import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useLocale, useT } from '@/lib/i18n/client'
import { intlLocale, type Locale } from '@/lib/i18n/locales'
import { displayUnit } from '@/lib/nutrition/translations'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { Recipe } from '@/types/database'
import { LikeButton } from './like-button'
import { RecipeArt } from './recipe-art'

function quantity(q: number | null, unit: string | null, locale: Locale): string {
  if (q == null) return ''
  const n = new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 1 }).format(q)
  const u = displayUnit(unit, locale)
  return `${n}${u ? ` ${u}` : ''}`
}

/** Bottom sheet on phones, centered dialog on larger screens. */
export function RecipeDetailSheet({
  recipe,
  why,
  liked,
  imageReady = false,
  translating = false,
  onToggleLike,
  onClose,
}: {
  recipe: Recipe | null
  why?: string | null
  liked: boolean
  imageReady?: boolean
  /** The text is still being translated: shown in its base language meanwhile. */
  translating?: boolean
  onToggleLike: (id: string, want: boolean) => void
  onClose: () => void
}) {
  const t = useT()
  const locale = useLocale()
  return (
    <Dialog.Root open={recipe !== null} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col overflow-hidden rounded-t-2xl bg-[var(--card)] text-[var(--card-foreground)] shadow-xl focus:outline-none md:inset-auto md:left-1/2 md:top-1/2 md:w-full md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl"
        >
          {recipe && (
            <>
              <div className="relative shrink-0">
                <RecipeArt
                  recipeId={recipe.id}
                  slot={recipe.meal_slot}
                  emoji={recipe.emoji}
                  imageReady={imageReady}
                  className="h-36 w-full"
                />
                <LikeButton
                  title={recipe.title}
                  liked={liked}
                  onToggle={() => onToggleLike(recipe.id, !liked)}
                  className="absolute left-3 top-3"
                />
                <Dialog.Close
                  aria-label={t('nutrition.detail.close')}
                  className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--background)]/90 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <X className="h-5 w-5" aria-hidden />
                </Dialog.Close>
              </div>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                    {t(`nutrition.slot.${recipe.meal_slot}` as DictKey)}
                  </p>
                  <Dialog.Title className="text-lg font-bold">{recipe.title}</Dialog.Title>
                  <Dialog.Description className="text-sm text-[var(--muted-foreground)]">
                    {recipe.description ?? t('nutrition.detail.description')}
                  </Dialog.Description>
                  {translating && (
                    <p role="status" data-testid="translating" className="text-xs text-[var(--muted-foreground)]">
                      {t('nutrition.translating')}
                    </p>
                  )}
                  {why && (
                    <p className="text-xs">
                      <span className="font-semibold">{t('nutrition.why')} </span>
                      {why}
                    </p>
                  )}
                </div>

                <section>
                  <h3 className="mb-1 text-sm font-semibold">{t('nutrition.detail.macros')}</h3>
                  <dl className="grid grid-cols-4 gap-2 text-center text-xs">
                    {(
                      [
                        ['nutrition.macro.kcal', recipe.macros.kcal, 'nutrition.unit.kcal'],
                        ['nutrition.macro.protein', recipe.macros.protein_g, 'nutrition.unit.g'],
                        ['nutrition.macro.carbs', recipe.macros.carbs_g, 'nutrition.unit.g'],
                        ['nutrition.macro.fat', recipe.macros.fat_g, 'nutrition.unit.g'],
                      ] as const
                    ).map(([name, value, unit]) => (
                      <div key={name} className="min-w-0 rounded-lg border border-[var(--border)] p-2">
                        <dt className="truncate text-[var(--muted-foreground)]">{t(name)}</dt>
                        <dd className="font-semibold">
                          {Math.round(value)} {t(unit)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>

                <section>
                  <h3 className="mb-1 text-sm font-semibold">{t('nutrition.detail.ingredients')}</h3>
                  <ul className="space-y-1 text-sm">
                    {recipe.ingredients.map((i) => (
                      <li key={i.name} className="flex justify-between gap-3">
                        <span className="min-w-0 break-words">{i.name}</span>
                        <span className="shrink-0 text-[var(--muted-foreground)]">{quantity(i.quantity, i.unit, locale)}</span>
                      </li>
                    ))}
                  </ul>
                </section>

                <section>
                  <h3 className="mb-1 text-sm font-semibold">{t('nutrition.detail.steps')}</h3>
                  <ol className="list-decimal space-y-1 pl-5 text-sm">
                    {recipe.steps.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ol>
                </section>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
