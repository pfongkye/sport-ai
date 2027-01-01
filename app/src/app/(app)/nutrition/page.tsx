import type { ComponentProps } from 'react'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { requireFeaturePage } from '@/lib/features/guard'
import { createClient } from '@/lib/supabase/server'
import { getT } from '@/lib/i18n/server'
import { TZ_COOKIE } from '@/lib/plan/timezone'
import { likedRecipeIds } from '@/lib/ai/data/nutrition'
import {
  favoriteRecipes,
  fuelingContext,
  logSuggestions,
  recommendForDay,
} from '@/lib/nutrition/service'
import { scheduleRecipeImages } from '@/lib/nutrition/images-server'
import { localizeAndSchedule } from '@/lib/nutrition/translations-server'
import {
  loadEnergyAvailability,
  type EnergyAvailabilityResult,
} from '@/lib/athlete/energy-availability-service'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'
import { NutritionView } from '@/components/nutrition/nutrition-view'
import type { Recipe } from '@/types/database'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT()
  return { title: t('nav.nutrition') }
}

export default async function NutritionPage() {
  const { t, locale } = await getT()
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  await requireFeaturePage('nutrition', user.email)

  let props: ComponentProps<typeof NutritionView> | null = null
  try {
    const tz = (await cookies()).get(TZ_COOKIE)?.value ?? null
    const fueling = await fuelingContext(supabase, user.id, tz, undefined, { locale })
    const recs = await recommendForDay(supabase, user.id, fueling, { locale })
    const cards = recs.flatMap((r) => (r.card ? [r.card] : []))
    await logSuggestions(supabase, user.id, fueling, cards).catch((e) =>
      console.error('[nutrition page] suggestion log failed:', e)
    )

    const [rawFavorites, liked] = await Promise.all([
      favoriteRecipes(supabase, user.id),
      likedRecipeIds(supabase, user.id),
    ])
    // Full recipes (ingredients, steps) for the detail sheet. Favorites already carry theirs.
    const have = new Map<string, Recipe>(rawFavorites.map((r) => [r.id, r]))
    const missing = cards.map((c) => c.id).filter((id) => !have.has(id))
    if (missing.length) {
      const { data } = await supabase.from('recipes').select('*').in('id', missing)
      for (const r of (data ?? []) as Recipe[]) have.set(r.id, r)
    }
    // Everything the page shows, in the user's language. Recipes without a translation yet stay
    // in their base language and are translated in the background (the view polls for them).
    const shown = [...have.values()].filter(
      (r) => cards.some((c) => c.id === r.id) || rawFavorites.some((f) => f.id === r.id)
    )
    const localized = await localizeAndSchedule(supabase, user.id, locale, shown)
    const byId = new Map(localized.recipes.map((r) => [r.id, r]))
    const favorites = rawFavorites.map((r) => byId.get(r.id) ?? r)
    const recipes = Object.fromEntries(cards.flatMap((c) => (byId.has(c.id) ? [[c.id, byId.get(c.id)!]] : [])))
    const pendingTranslationIds = [...new Set([...localized.pending, ...cards.flatMap((c) => (c.translationPending ? [c.id] : []))])]

    // Energy availability (Req 3.4). A failed read hides the card and leaves the page as it was.
    let energyAvailability: EnergyAvailabilityResult | null = null
    try {
      energyAvailability = await loadEnergyAvailability(supabase, user.id, {
        tz: resolveAthleteTimeZone({ cookieTz: tz }),
      })
    } catch (e) {
      console.error('[nutrition page] energy availability failed:', e)
    }

    // Generate missing images after the page is sent; the view polls and swaps them in.
    scheduleRecipeImages(user.id, Object.values(recipes))

    props = {
      dayType: fueling.dayType,
      daily: fueling.daily,
      duringExercise: fueling.duringExercise,
      hydration: fueling.hydration,
      timeline: recs.map((r) => ({ slot: r.slot, target: r.target, card: r.card })),
      recipes,
      favorites,
      likedIds: [...liked],
      pendingTranslationIds,
      energyAvailability,
    }
  } catch (e) {
    console.error('[nutrition page]', e)
  }

  if (!props) {
    return (
      <div className="p-4 md:p-6">
        <h1 className="text-2xl font-bold text-[var(--foreground)]">{t('nutrition.title')}</h1>
        <p role="alert" className="mt-2 text-sm text-[var(--destructive)]">
          {t('nutrition.loadError')}
        </p>
      </div>
    )
  }
  return <NutritionView {...props} />
}
