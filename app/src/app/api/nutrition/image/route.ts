import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireFeature } from '@/lib/features/guard'
import { apiError } from '@/lib/i18n/api-error'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_IDS = 20

/**
 * GET /api/nutrition/image?ids=a,b
 * Which of these recipes have a generated image yet. The page polls this while images are
 * being generated in the background; it never starts a generation itself.
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',').filter(Boolean)
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((i) => UUID.test(i))) {
    return apiError('api.nutritionInvalid', 400)
  }
  try {
    const { data, error } = await supabase.from('recipes').select('id, image_path').in('id', ids)
    if (error) throw error
    const ready = ((data ?? []) as Array<{ id: string; image_path: string | null }>)
      .filter((r) => r.image_path)
      .map((r) => r.id)
    return NextResponse.json({ ready })
  } catch (e) {
    console.error('[nutrition/image]', e)
    return apiError('api.nutritionFailed', 500)
  }
}
