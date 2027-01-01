'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { http } from '@/lib/http'
import { useLocale, useT } from '@/lib/i18n/client'
import type { RecipeCard } from '@/lib/nutrition/cards'
import type { NutritionDayType, RecipeMealSlot } from '@/lib/nutrition/types'
import type { DailyTargets } from '@/lib/nutrition/day-type'
import type { HydrationGuidance } from '@/lib/nutrition/hydration'
import type { SessionFuel } from '@/lib/nutrition/service'
import type { Recipe } from '@/types/database'
import { cn } from '@/lib/utils'
import { LikeButton } from './like-button'
import { MealSlotCarousel, type SlotEntry } from './meal-slot-carousel'
import { RecipeArt } from './recipe-art'
import { RecipeDetailSheet } from './recipe-detail-sheet'
import { useRecipeImages } from './use-recipe-images'
import { useRecipeTranslations } from './use-recipe-translations'
import { applyTranslation } from '@/lib/nutrition/translations'
import { localizeWhy } from './why'
import { TodayHero } from './today-hero'
import { MealLogger } from './meal-logger'
import { EnergyAvailabilityCard } from '@/components/athlete/energy-availability-card'
import { RecommendationNote } from '@/components/athlete/recommendation-note'
import type { EnergyAvailabilityResult } from '@/lib/athlete/energy-availability-service'
import { DuringExercise } from './during-exercise'
import { HydrationGuide } from './hydration-guide'
import { optimisticLike, sumMacros, withLike } from './ui-state'

export interface NutritionViewProps {
  dayType: NutritionDayType
  daily: DailyTargets
  duringExercise: SessionFuel[]
  hydration: HydrationGuidance
  timeline: SlotEntry[]
  /** Full recipes for every card in the timeline, keyed by id. */
  recipes: Record<string, Recipe>
  favorites: Recipe[]
  likedIds: string[]
  /** Recipes still being translated into the user's language (shown in their base language meanwhile). */
  pendingTranslationIds?: string[]
  /** Energy availability of the last 7 days (Req 3.4). Null when it could not be read. */
  energyAvailability?: EnergyAvailabilityResult | null
}

type Tab = 'today' | 'favorites'

async function sendLike(id: string, want: boolean): Promise<boolean> {
  const res = await http('/api/nutrition/like', {
    method: want ? 'POST' : 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipeId: id }),
  })
  return res.ok
}

async function sendSkip(id: string, slot: RecipeMealSlot): Promise<boolean> {
  const res = await http('/api/nutrition/skip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipeId: id, slot }),
  })
  return res.ok
}

export function NutritionView({
  dayType,
  daily,
  duringExercise,
  hydration,
  timeline: baseTimeline,
  recipes: baseRecipes,
  favorites: baseFavorites,
  likedIds,
  pendingTranslationIds = [],
  energyAvailability = null,
}: NutritionViewProps) {
  const t = useT()
  const locale = useLocale()
  const router = useRouter()
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set())
  const [tab, setTab] = useState<Tab>('today')
  const [liked, setLiked] = useState<Set<string>>(() => new Set(likedIds))
  const [openId, setOpenId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Translations that finished after the page loaded replace the base-language text in place.
  const arrived = useRecipeTranslations(pendingTranslationIds)
  const pending = useMemo(
    () => new Set(pendingTranslationIds.filter((id) => !arrived.has(id))),
    [pendingTranslationIds, arrived]
  )
  const recipes = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(baseRecipes).map(([id, r]) => [id, arrived.has(id) ? applyTranslation(r, arrived.get(id)!) : r])
      ),
    [baseRecipes, arrived]
  )
  const favorites = useMemo(
    () => baseFavorites.map((r) => (arrived.has(r.id) ? applyTranslation(r, arrived.get(r.id)!) : r)),
    [baseFavorites, arrived]
  )
  const timeline = useMemo(
    () =>
      baseTimeline.map((e) =>
        e.card && arrived.has(e.card.id) ? { ...e, card: { ...e.card, title: arrived.get(e.card.id)!.title } } : e
      ),
    [baseTimeline, arrived]
  )

  const known = useMemo(() => {
    const m = new Map<string, Recipe>(Object.entries(recipes))
    for (const f of favorites) m.set(f.id, f)
    return m
  }, [recipes, favorites])
  // Favorites tab: every recipe we know about that is currently liked, newest likes first from the server.
  const favoriteList = useMemo(() => {
    const ordered = favorites.filter((r) => liked.has(r.id))
    const seen = new Set(ordered.map((r) => r.id))
    const extra = [...liked].flatMap((id) => (!seen.has(id) && known.has(id) ? [known.get(id)!] : []))
    return [...extra, ...ordered]
  }, [favorites, liked, known])

  const imageReady = useRecipeImages(
    [...known.keys()],
    [...known.values()].filter((r) => r.image_path).map((r) => r.id)
  )

  const cards = new Map<string, RecipeCard>()
  for (const e of timeline) if (e.card) cards.set(e.card.id, e.card)
  const planned = sumMacros(timeline.map((e) => e.card?.macros))
  const hasAny = timeline.some((e) => e.card)

  async function toggleLike(id: string, want: boolean) {
    setError(null)
    const ok = await optimisticLike(
      id,
      want,
      (rid, l) => setLiked((prev) => withLike(prev, rid, l)),
      sendLike
    )
    if (!ok) setError(t('nutrition.likeError'))
  }

  async function skip(id: string, slot: RecipeMealSlot) {
    setError(null)
    setSkipped((prev) => new Set(prev).add(id))
    let ok = false
    try {
      ok = await sendSkip(id, slot)
    } catch {
      ok = false
    }
    if (!ok) {
      setSkipped((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      setError(t('nutrition.skipError'))
      return
    }
    // Re-render the server page: today's ranking now drops the skipped recipe and picks the next one.
    router.refresh()
  }

  const open = openId ? (known.get(openId) ?? null) : null

  return (
    <div className="min-w-0 space-y-4 p-4 md:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-[var(--foreground)]">{t('nutrition.title')}</h1>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t('nutrition.subtitle')}</p>
        </div>
        <Link
          href="/settings"
          className="shrink-0 rounded-md px-2 py-2 text-xs font-medium text-[var(--primary)] underline-offset-2 hover:underline"
        >
          {t('nutrition.preferencesLink')}
        </Link>
      </div>

      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--muted)] p-1">
        {(['today', 'favorites'] as const).map((id) => (
          <button
            key={id}
            role="tab"
            type="button"
            id={`nutrition-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`nutrition-panel-${id}`}
            onClick={() => setTab(id)}
            className={cn(
              'min-h-11 rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]',
              tab === id
                ? 'bg-[var(--background)] text-[var(--foreground)] shadow-sm'
                : 'text-[var(--muted-foreground)]'
            )}
          >
            {t(id === 'today' ? 'nutrition.tab.today' : 'nutrition.tab.favorites')}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="text-sm text-[var(--destructive)]">
          {error}
        </p>
      )}

      {tab === 'today' ? (
        <div
          role="tabpanel"
          id="nutrition-panel-today"
          aria-labelledby="nutrition-tab-today"
          className="min-w-0 space-y-4"
        >
          <TodayHero
            dayType={dayType}
            timeline={timeline.map((e) => ({ slot: e.slot, target: e.target }))}
            planned={planned}
            daily={daily}
          />
          {energyAvailability && (
            <EnergyAvailabilityCard
              result={energyAvailability}
              locale={locale}
              showNote={false}
            />
          )}
          <DuringExercise sessions={duringExercise} />
          <MealLogger />
          {hasAny ? (
            <MealSlotCarousel
              entries={timeline}
              liked={liked}
              imageReady={imageReady}
              skipped={skipped}
              pending={pending}
              onOpen={setOpenId}
              onToggleLike={toggleLike}
              onSkip={skip}
            />
          ) : (
            <div className="rounded-lg border border-dashed border-[var(--border)] p-6 text-center">
              <p className="text-3xl" aria-hidden>
                🥗
              </p>
              <p className="mt-2 font-semibold text-[var(--foreground)]">{t('nutrition.empty')}</p>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t('nutrition.emptyHelp')}</p>
            </div>
          )}
          <HydrationGuide hydration={hydration} />
          <div data-testid="nutrition-recommendation-note">
            <RecommendationNote locale={locale} />
          </div>
        </div>
      ) : (
        <div
          role="tabpanel"
          id="nutrition-panel-favorites"
          aria-labelledby="nutrition-tab-favorites"
          className="min-w-0"
        >
          {favoriteList.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border)] p-6 text-center">
              <p className="text-3xl" aria-hidden>
                ❤️
              </p>
              <p className="mt-2 font-semibold text-[var(--foreground)]">{t('nutrition.favorites.empty')}</p>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t('nutrition.favorites.emptyHelp')}</p>
            </div>
          ) : (
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-3" data-testid="favorites-list">
              {favoriteList.map((r) => (
                <li
                  key={r.id}
                  className="relative min-w-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-sm"
                >
                  <button
                    type="button"
                    onClick={() => setOpenId(r.id)}
                    aria-label={t('nutrition.openRecipe', { title: r.title })}
                    className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                  >
                    <RecipeArt
                      recipeId={r.id}
                      slot={r.meal_slot}
                      emoji={r.emoji}
                      imageReady={imageReady.has(r.id)}
                      className="h-24 w-full"
                    />
                    <p className="line-clamp-2 px-3 pt-3 text-sm font-semibold text-[var(--foreground)]">{r.title}</p>
                    <p className="min-h-4 px-3 pb-3 text-xs text-[var(--muted-foreground)]">
                      {pending.has(r.id) && <span data-testid="translating">{t('nutrition.translating')}</span>}
                    </p>
                  </button>
                  <LikeButton
                    title={r.title}
                    liked={liked.has(r.id)}
                    onToggle={() => void toggleLike(r.id, !liked.has(r.id))}
                    className="absolute right-1.5 top-1.5"
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <RecipeDetailSheet
        recipe={open}
        why={openId && cards.has(openId) ? localizeWhy(t, cards.get(openId)!) : null}
        imageReady={openId ? imageReady.has(openId) : false}
        translating={openId ? pending.has(openId) : false}
        liked={openId ? liked.has(openId) : false}
        onToggleLike={toggleLike}
        onClose={() => setOpenId(null)}
      />
    </div>
  )
}
