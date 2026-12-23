import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireFeature } from '@/lib/features/guard'
import { apiError, apiLocale } from '@/lib/i18n/api-error'
import { LOCALE_FORMAT, localizeRecipes } from '@/lib/nutrition/translations'
import type { Recipe } from '@/types/database'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_IDS = 20

/**
 * GET /api/nutrition/translations?ids=a,b&locale=fr
 * For each recipe: whether its text is available in the locale (default: the request locale) and
 * if so the localized title, description, ingredient names with unit text, and steps. The page
 * polls this while translations are produced in the background; it never starts one itself.
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  const params = new URL(request.url).searchParams
  const ids = (params.get('ids') ?? '').split(',').filter(Boolean)
  const locale = params.get('locale') ?? (await apiLocale())
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((i) => UUID.test(i)) || !LOCALE_FORMAT.test(locale)) {
    return apiError('api.nutritionInvalid', 400)
  }
  try {
    const { data, error } = await supabase.from('recipes').select('*').in('id', ids)
    if (error) throw error
    const { recipes, missing } = await localizeRecipes(supabase, (data ?? []) as Recipe[], locale)
    const pending = new Set(missing)
    return NextResponse.json({
      locale,
      items: recipes.map((r) =>
        pending.has(r.id)
          ? { id: r.id, ready: false }
          : {
              id: r.id,
              ready: true,
              title: r.title,
              description: r.description,
              ingredients: r.ingredients.map((i) => ({ name: i.name, unit: i.unit })),
              steps: r.steps,
            }
      ),
    })
  } catch (e) {
    console.error('[nutrition/translations]', e)
    return apiError('api.nutritionFailed', 500)
  }
}
