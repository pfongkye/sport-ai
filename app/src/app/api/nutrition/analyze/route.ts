import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireFeature } from '@/lib/features/guard'
import { apiError } from '@/lib/i18n/api-error'
import { getLocale } from '@/lib/i18n/server'
import { sumMacros } from '@/lib/nutrition/food-composition'
import { analyzeMeal, MealAnalysisError, type MealInput } from '@/lib/nutrition/meal-analysis'
import { claimAnalysis } from '@/lib/nutrition/meal-log'

export const runtime = 'nodejs'

const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_TEXT_CHARS = 500
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** The declared MIME type is client supplied: check the file signature too. */
function matchesImageType(b: Uint8Array, type: string): boolean {
  const at = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0))
  if (type === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  if (type === 'image/png') return b[0] === 0x89 && at(1, 'PNG')
  if (type === 'image/webp') return at(0, 'RIFF') && at(8, 'WEBP')
  return false
}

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
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  let text: string | undefined
  let image: MealInput['image']
  try {
    if ((request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const declared = Number(request.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES + 64 * 1024) return apiError('api.nutritionImageTooLarge', 413)
      const form = await request.formData()
      const t = form.get('text')
      text = typeof t === 'string' ? t : undefined
      const file = form.get('image')
      if (file instanceof File) {
        if (!IMAGE_TYPES.includes(file.type)) return apiError('api.nutritionImageType', 415)
        if (file.size > MAX_IMAGE_BYTES) return apiError('api.nutritionImageTooLarge', 413)
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (!matchesImageType(bytes, file.type)) return apiError('api.nutritionImageType', 415)
        image = { bytes, mediaType: file.type }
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
    const items = await analyzeMeal(user.id, { text, image, locale: await getLocale() })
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
