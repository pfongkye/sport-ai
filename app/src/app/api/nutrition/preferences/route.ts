import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireFeature } from '@/lib/features/guard'
import { apiError } from '@/lib/i18n/api-error'
import { userNutritionPreferences } from '@/lib/ai/data/nutrition'
import { parsePreferences, savePreferences } from '@/lib/nutrition/service'

export const runtime = 'nodejs'

/** GET /api/nutrition/preferences: the caller's dietary preferences (defaults when unset). */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off
  try {
    return NextResponse.json({ preferences: await userNutritionPreferences(supabase, user.id) })
  } catch (e) {
    console.error('[nutrition/preferences]', e)
    return apiError('api.nutritionFailed', 500)
  }
}

/**
 * PUT /api/nutrition/preferences
 * Body: { diet, allergies[], dislikes[], cuisines[] }. Allergies must be known allergen ids.
 */
export async function PUT(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return apiError('api.preferencesInvalid', 400)
  }
  const prefs = parsePreferences(body)
  if (!prefs) return apiError('api.preferencesInvalid', 400)
  try {
    await savePreferences(supabase, user.id, prefs)
    return NextResponse.json({ preferences: prefs })
  } catch (e) {
    console.error('[nutrition/preferences]', e)
    return apiError('api.nutritionFailed', 500)
  }
}
