import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { apiError } from '@/lib/i18n/api-error'
import { favoriteRecipes } from '@/lib/nutrition/service'

export const runtime = 'nodejs'

/** GET /api/nutrition/favorites: the caller's liked recipes, newest like first. */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    return NextResponse.json({ recipes: await favoriteRecipes(supabase, user.id) })
  } catch (e) {
    console.error('[nutrition/favorites]', e)
    return apiError('api.nutritionFailed', 500)
  }
}
