import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { requireFeature } from '@/lib/features/guard'
import { apiError, apiLocale } from '@/lib/i18n/api-error'
import { TZ_COOKIE } from '@/lib/plan/timezone'
import { fuelingContext, logSuggestions, recommendForDay } from '@/lib/nutrition/service'
import { scheduleMissingTranslations } from '@/lib/nutrition/translations-server'
import { recipesNeedingImages, scheduleRecipeImages } from '@/lib/nutrition/images-server'

export const runtime = 'nodejs'

/**
 * GET /api/nutrition/today
 * Day type, daily targets, fueling timeline and one ranked recipe per slot with
 * a "why" line. Logs what was shown to recipe_suggestions.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  try {
    const tz = (await cookies()).get(TZ_COOKIE)?.value ?? null
    const locale = await apiLocale()
    const f = await fuelingContext(supabase, user.id, tz, undefined, { locale })
    const recs = await recommendForDay(supabase, user.id, f, { locale })
    await logSuggestions(
      supabase,
      user.id,
      f,
      recs.flatMap((r) => (r.card ? [r.card] : []))
    ).catch((e) => console.error('[nutrition/today] suggestion log failed:', e))
    // Recipes without an image get one generated after the response; hasImage flips when it is ready.
    scheduleRecipeImages(user.id, await recipesNeedingImages(supabase, recs.flatMap((r) => (r.card && !r.card.hasImage ? [r.card.id] : []))))
    // Titles still in their base language get translated after the response; cards say which.
    await scheduleMissingTranslations(
      supabase,
      user.id,
      locale,
      recs.flatMap((r) => (r.card?.translationPending ? [r.card.id] : []))
    )
    return NextResponse.json({
      date: f.date,
      dayType: f.dayType,
      weightKg: f.weightKg,
      daily: f.daily,
      duringExercise: f.duringExercise,
      hydration: f.hydration,
      timeline: recs.map((r) => ({ slot: r.slot, target: r.target, recipe: r.card })),
    })
  } catch (e) {
    console.error('[nutrition/today]', e)
    return apiError('api.nutritionFailed', 500)
  }
}
