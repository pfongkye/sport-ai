import type { ComponentProps } from 'react'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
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
import { NutritionView } from '@/components/nutrition/nutrition-view'
import type { Recipe } from '@/types/database'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT()
  return { title: t('nav.nutrition') }
}

export default async function NutritionPage() {
  const { t } = await getT()
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  let props: ComponentProps<typeof NutritionView> | null = null
  try {
    const tz = (await cookies()).get(TZ_COOKIE)?.value ?? null
    const fueling = await fuelingContext(supabase, user.id, tz)
    const recs = await recommendForDay(supabase, user.id, fueling)
    const cards = recs.flatMap((r) => (r.card ? [r.card] : []))
    await logSuggestions(supabase, user.id, fueling, cards).catch((e) =>
      console.error('[nutrition page] suggestion log failed:', e)
    )

    const [favorites, liked] = await Promise.all([
      favoriteRecipes(supabase, user.id),
      likedRecipeIds(supabase, user.id),
    ])
    // Full recipes (ingredients, steps) for the detail sheet. Favorites already carry theirs.
    const have = new Map<string, Recipe>(favorites.map((r) => [r.id, r]))
    const missing = cards.map((c) => c.id).filter((id) => !have.has(id))
    if (missing.length) {
      const { data } = await supabase.from('recipes').select('*').in('id', missing)
      for (const r of (data ?? []) as Recipe[]) have.set(r.id, r)
    }
    const recipes = Object.fromEntries(cards.flatMap((c) => (have.has(c.id) ? [[c.id, have.get(c.id)!]] : [])))

    // Generate missing images after the page is sent; the view polls and swaps them in.
    scheduleRecipeImages(user.id, Object.values(recipes))

    props = {
      dayType: fueling.dayType,
      daily: fueling.daily,
      timeline: recs.map((r) => ({ slot: r.slot, target: r.target, card: r.card })),
      recipes,
      favorites,
      likedIds: [...liked],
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
