import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireFeature } from '@/lib/features/guard'
import { apiError } from '@/lib/i18n/api-error'
import { likeRecipe, unlikeRecipe } from '@/lib/nutrition/service'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function handle(request: Request, like: boolean) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  let body: { recipeId?: unknown }
  try {
    body = (await request.json()) as { recipeId?: unknown }
  } catch {
    return apiError('api.nutritionInvalid', 400)
  }
  const id = body?.recipeId
  if (typeof id !== 'string' || !UUID.test(id)) return apiError('api.nutritionInvalid', 400)

  try {
    if (like) {
      if (!(await likeRecipe(supabase, user.id, id))) return apiError('api.recipeNotFound', 404)
    } else {
      await unlikeRecipe(supabase, user.id, id)
    }
    return NextResponse.json({ recipeId: id, liked: like })
  } catch (e) {
    console.error('[nutrition/like]', e)
    return apiError('api.nutritionFailed', 500)
  }
}

/** POST /api/nutrition/like  { recipeId }  Idempotent; the user id comes from the session. */
export const POST = (request: Request) => handle(request, true)
/** DELETE /api/nutrition/like  { recipeId }  Idempotent. */
export const DELETE = (request: Request) => handle(request, false)
