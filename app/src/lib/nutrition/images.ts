import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Recipe } from '@/types/database'

type Client = SupabaseClient<Database>

export const RECIPE_IMAGE_BUCKET = 'recipe-images'

/** Generations (attempts, including failed ones) one user may trigger per UTC day. */
export const DEFAULT_DAILY_CAP = 10
/** A pending claim older than this is treated as dead (crashed request) and may be retried. */
const STALE_PENDING_MS = 5 * 60_000
/** Recipes handled by one request, so a page load cannot fan out into many paid calls. */
const MAX_PER_CALL = 4

const STYLE_PROMPT =
  'Top-down food photography, shot from directly above on a clean neutral light-grey surface, ' +
  'soft natural daylight, the dish plated simply and centred with generous margin, no hands, ' +
  'no text, no logos, no people, no packaging, appetising and realistic.'

/** Fixed style plus what the dish is. The recipe text never changes the style part. */
export function imagePrompt(recipe: Pick<Recipe, 'title' | 'ingredients'>): string {
  const main = recipe.ingredients
    .slice(0, 6)
    .map((i) => i.name)
    .join(', ')
  return `${STYLE_PROMPT} Dish: ${recipe.title.slice(0, 120)}${main ? `. Main ingredients: ${main.slice(0, 200)}` : ''}.`
}

export interface GeneratedImage {
  bytes: Uint8Array
  mediaType: string
}

export interface ImageDeps {
  /** Returns false when no provider/key is available (the placeholder stays). */
  canGenerate: () => Promise<boolean>
  generate: (prompt: string) => Promise<GeneratedImage>
  dailyCap?: number
  now?: () => Date
}

export type ImageOutcome = 'exists' | 'no-model' | 'capped' | 'busy' | 'generated' | 'failed'

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

function startOfUtcDay(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
}

/**
 * Generates and stores the image for one recipe. `admin` must be the service-role client:
 * recipes.image_path of a global recipe and the bucket are not writable by users.
 * Never throws; the outcome says what happened.
 */
export async function generateRecipeImage(
  admin: Client,
  userId: string,
  recipe: Pick<Recipe, 'id' | 'title' | 'ingredients' | 'image_path'>,
  deps: ImageDeps
): Promise<ImageOutcome> {
  let claimId: string | null = null
  try {
    if (recipe.image_path) return 'exists'
    if (!(await deps.canGenerate())) return 'no-model'
    const now = (deps.now ?? (() => new Date()))()

    const { data: used, error: cErr } = await admin
      .from('recipe_image_generations')
      .select('id')
      .eq('user_id', userId)
      .gte('created_at', startOfUtcDay(now))
    if (cErr) throw cErr
    if (((used ?? []) as unknown[]).length >= (deps.dailyCap ?? DEFAULT_DAILY_CAP)) return 'capped'

    // Free a dead claim, then claim the recipe. The partial unique index lets one request win.
    await admin
      .from('recipe_image_generations')
      .update({ status: 'failed' })
      .eq('recipe_id', recipe.id)
      .eq('status', 'pending')
      .lte('created_at', new Date(now.getTime() - STALE_PENDING_MS).toISOString())
    const { data: claim, error: insErr } = await admin
      .from('recipe_image_generations')
      .insert({ user_id: userId, recipe_id: recipe.id, status: 'pending', created_at: now.toISOString() })
      .select('id')
      .single()
    if (insErr) {
      if ((insErr as { code?: string }).code === '23505') return 'busy'
      throw insErr
    }
    claimId = (claim as { id: string }).id

    const image = await deps.generate(imagePrompt(recipe))
    const ext = EXT[image.mediaType] ?? 'png'
    const path = `${recipe.id}.${ext}`
    const { error: upErr } = await admin.storage
      .from(RECIPE_IMAGE_BUCKET)
      .upload(path, image.bytes, { contentType: image.mediaType, upsert: true })
    if (upErr) throw upErr
    const { error: setErr } = await admin.from('recipes').update({ image_path: path }).eq('id', recipe.id)
    if (setErr) throw setErr
    await admin.from('recipe_image_generations').update({ status: 'done' }).eq('id', claimId)
    return 'generated'
  } catch (e) {
    console.error('[nutrition/images] generation failed:', e instanceof Error ? e.message : String(e))
    if (claimId) {
      await admin
        .from('recipe_image_generations')
        .update({ status: 'failed' })
        .eq('id', claimId)
        .then(
          () => undefined,
          () => undefined
        )
    }
    return 'failed'
  }
}

/** Generates images for recipes that have none, one at a time, stopping when the cap is hit. */
export async function ensureRecipeImages(
  admin: Client,
  userId: string,
  recipes: Array<Pick<Recipe, 'id' | 'title' | 'ingredients' | 'image_path'>>,
  deps: ImageDeps
): Promise<void> {
  const todo = recipes.filter((r) => !r.image_path).slice(0, MAX_PER_CALL)
  for (const r of todo) {
    const outcome = await generateRecipeImage(admin, userId, r, deps)
    if (outcome === 'no-model' || outcome === 'capped') return
  }
}
