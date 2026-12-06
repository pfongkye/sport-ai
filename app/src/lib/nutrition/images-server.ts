import { after } from 'next/server'
import { generateImage } from 'ai'
import { createAdminClient } from '@/lib/supabase/server'
import { resolveImageModel, resolveUserAISettings } from '@/lib/ai/provider'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Recipe } from '@/types/database'
import { ensureRecipeImages, type GeneratedImage, type ImageDeps } from './images'

type Pending = Pick<Recipe, 'id' | 'title' | 'ingredients' | 'image_path'>

/** NUTRITION_IMAGES_DISABLED=1 turns generation off (used by e2e so no provider is ever called). */
export function imagesDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NUTRITION_IMAGES_DISABLED === '1' || env.NUTRITION_IMAGES_DISABLED === 'true'
}

function dailyCap(): number | undefined {
  const n = Number(process.env.NUTRITION_IMAGE_DAILY_CAP)
  return Number.isInteger(n) && n >= 0 ? n : undefined
}

/** Loads the fields needed to prompt for these recipes (RLS-scoped, so only visible recipes). */
export async function recipesNeedingImages(supabase: SupabaseClient<Database>, ids: string[]): Promise<Pending[]> {
  if (imagesDisabled() || ids.length === 0) return []
  const { data, error } = await supabase.from('recipes').select('id, title, ingredients, image_path').in('id', ids)
  if (error) {
    console.error('[nutrition/images] recipe lookup failed:', error.message)
    return []
  }
  return (data ?? []) as Pending[]
}

/** Real provider deps: the user's provider and key first, then a system key, else no model. */
export async function providerImageDeps(userId: string): Promise<ImageDeps> {
  const { settings, userApiKey } = await resolveUserAISettings(userId)
  const resolved = resolveImageModel(settings?.ai_provider, userApiKey)
  return {
    canGenerate: async () => resolved !== null,
    dailyCap: dailyCap(),
    generate: async (prompt): Promise<GeneratedImage> => {
      if (!resolved) throw new Error('no image model')
      const { image } = await generateImage({
        model: resolved.model,
        prompt,
        // OpenAI takes `size`, Gemini takes `aspectRatio`; each provider ignores the other with a warning.
        ...(resolved.provider === 'google' ? { aspectRatio: '4:3' as const } : { size: '1536x1024' as const }),
        maxRetries: 1,
        abortSignal: AbortSignal.timeout(90_000),
      })
      return { bytes: image.uint8Array, mediaType: image.mediaType }
    },
  }
}

/**
 * Starts image generation for recipes without one AFTER the response is sent, so the page
 * never waits on a provider. Safe to call anywhere: failures are logged, never thrown.
 */
export function scheduleRecipeImages(
  userId: string,
  recipes: Pending[],
  makeDeps: (userId: string) => Promise<ImageDeps> = providerImageDeps
): void {
  if (imagesDisabled()) return
  const todo = recipes.filter((r) => !r.image_path)
  if (todo.length === 0) return
  try {
    after(async () => {
      try {
        const admin = await createAdminClient()
        await ensureRecipeImages(admin, userId, todo, await makeDeps(userId))
      } catch (e) {
        console.error('[nutrition/images] background generation failed:', e instanceof Error ? e.message : String(e))
      }
    })
  } catch (e) {
    // after() throws outside a request scope; nothing to do then.
    console.error('[nutrition/images] could not schedule:', e instanceof Error ? e.message : String(e))
  }
}
