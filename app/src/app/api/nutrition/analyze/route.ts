import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { apiError } from '@/lib/i18n/api-error'
import { sumMacros } from '@/lib/nutrition/food-composition'
import { analyzeMeal, MealAnalysisError, type MealInput } from '@/lib/nutrition/meal-analysis'
import { claimAnalysis } from '@/lib/nutrition/meal-log'

export const runtime = 'nodejs'

const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_TEXT_CHARS = 500
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/**
 * POST /api/nutrition/analyze
 * JSON `{ text }` or multipart (`image` file, optional `text`). Identifies the foods and grams with the
 * user's model, then computes macros in code. Nothing is saved and the photo is discarded after
 * the call; the athlete edits and confirms through POST /api/nutrition/log.
 * Returns `{ source, items, totals }`; unknown foods have `macros: null` and `matched: false`.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return apiError('api.unauthorized', 401)

  let text: string | undefined
  let image: MealInput['image']
  try {
    if ((request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const form = await request.formData()
      const t = form.get('text')
      text = typeof t === 'string' ? t : undefined
      const file = form.get('image')
      if (file instanceof File) {
        if (!IMAGE_TYPES.includes(file.type)) return apiError('api.nutritionImageType', 415)
        if (file.size > MAX_IMAGE_BYTES) return apiError('api.nutritionImageTooLarge', 413)
        image = { bytes: new Uint8Array(await file.arrayBuffer()), mediaType: file.type }
      }
    } else {
      const body = (await request.json()) as { text?: unknown }
      text = typeof body?.text === 'string' ? body.text : undefined
    }
  } catch {
    return apiError('api.nutritionInvalid', 400)
  }
  text = text?.trim() || undefined
  if ((!text && !image) || (text && text.length > MAX_TEXT_CHARS)) return apiError('api.nutritionInvalid', 400)

  try {
    if (!(await claimAnalysis(supabase, user.id))) return apiError('api.nutritionAnalyzeCapped', 429)
    const items = await analyzeMeal(user.id, { text, image })
    return NextResponse.json({ source: image ? 'photo' : 'text', items, totals: sumMacros(items) })
  } catch (e) {
    if (e instanceof MealAnalysisError) {
      if (e.code === 'no_vision') return apiError('api.nutritionNoVision', 422)
      if (e.code === 'nothing_found') return apiError('api.nutritionNothingFound', 422)
      return apiError('api.nutritionAnalyzeFailed', 502)
    }
    console.error('[nutrition/analyze]', e)
    return apiError('api.nutritionAnalyzeFailed', 500)
  }
}
