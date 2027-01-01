import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { requireFeature } from '@/lib/features/guard'
import { apiError, apiLocale } from '@/lib/i18n/api-error'
import { TZ_COOKIE } from '@/lib/plan/timezone'
import { fuelingContext, skipRecipe } from '@/lib/nutrition/service'
import { MEAL_SLOTS, type RecipeMealSlot } from '@/lib/nutrition/types'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST /api/nutrition/skip  { recipeId, slot }
 * Marks today's suggestion as 'skipped' in recipe_suggestions. The ranking penalises skipped
 * recipes on later days and drops them from today's picks. Idempotent; the user comes from the session.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  let body: { recipeId?: unknown; slot?: unknown }
  try {
    body = (await request.json()) as { recipeId?: unknown; slot?: unknown }
  } catch {
    return apiError('api.nutritionInvalid', 400)
  }
  const { recipeId, slot } = body ?? {}
  if (
    typeof recipeId !== 'string' ||
    !UUID.test(recipeId) ||
    typeof slot !== 'string' ||
    !(MEAL_SLOTS as readonly string[]).includes(slot)
  ) {
    return apiError('api.nutritionInvalid', 400)
  }

  try {
    const tz = (await cookies()).get(TZ_COOKIE)?.value ?? null
    const f = await fuelingContext(supabase, user.id, tz, undefined, { locale: await apiLocale() })
    if (!(await skipRecipe(supabase, user.id, f, recipeId, slot as RecipeMealSlot))) {
      return apiError('api.recipeNotFound', 404)
    }
    return NextResponse.json({ recipeId, slot, skipped: true })
  } catch (e) {
    console.error('[nutrition/skip]', e)
    return apiError('api.nutritionFailed', 500)
  }
}
