import { generateObject } from 'ai'
import { z } from 'zod'
import { DEFAULT_MODELS, resolveModel, resolveUserAISettings } from '@/lib/ai/provider'
import type { AIProvider } from '@/types/database'
import { DEFAULT_LOCALE, LANGUAGE_NAMES, isLocale, type Locale } from '@/lib/i18n/locales'
import { computeMealItems, FOOD_PROMPT_NAMES, sanitizeLabel, type MealItem, type MealItemInput } from './food-composition'

/**
 * Meal identification. The model sees text or a photo and returns ONLY what was eaten and how many
 * grams (with its confidence). It has no field for nutrition values: macros are computed afterwards
 * by food-composition.ts, and anything extra a model returns is dropped by the schema.
 */
export const identifiedItemSchema = z.object({
  name: z.string().min(1).max(80),
  grams: z.number().min(1).max(5000),
  confidence: z.number().min(0).max(1),
  /** Display text in the athlete's language. Optional: a model that omits it just shows `name`. Sanitized after parsing. */
  label: z.string().optional(),
})
export const identifiedMealSchema = z.object({
  items: z.array(identifiedItemSchema).max(20),
})

export type MealAnalysisErrorCode = 'no_vision' | 'nothing_found' | 'model_failed'

export class MealAnalysisError extends Error {
  constructor(
    readonly code: MealAnalysisErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'MealAnalysisError'
  }
}

export interface MealImage {
  bytes: Uint8Array
  mediaType: string
}

export interface MealInput {
  text?: string
  image?: MealImage
  /** The athlete's language (user_settings.language). Only the display `label` follows it; default English. */
  locale?: Locale | string | null
}

const ANALYZE_TIMEOUT_MS = 45_000

/**
 * Whether a model reads images. Conservative allowlist by provider/model id: unknown models are
 * treated as text-only so the athlete gets a clear error instead of a garbled provider failure.
 */
export function modelSupportsVision(provider: AIProvider, modelId: string): boolean {
  const id = modelId.toLowerCase()
  switch (provider) {
    case 'openai':
      return /^(gpt-4o|gpt-4\.1|gpt-4\.5|gpt-5|gpt-4-turbo|gpt-4-vision|o1|o3|o4)/.test(id)
    case 'anthropic':
      return /^claude-(3|sonnet|opus|haiku)/.test(id) || /^claude-\d/.test(id)
    case 'google':
      return /^gemini/.test(id)
    case 'mistral':
      return /pixtral|mistral-(medium|small)-(3|4|latest|2503|2505|2506|26\d\d)|mistral-large-(2411|3)/.test(id)
    case 'openrouter': {
      // Ids look like "vendor/model": judge the model part with the vendor's own rules.
      const [vendor, ...rest] = id.split('/')
      const name = rest.join('/')
      if (!name) return false
      if (vendor === 'openai') return modelSupportsVision('openai', name)
      if (vendor === 'anthropic') return /^claude-(3|sonnet|opus|haiku)|^claude-\d/.test(name)
      if (vendor === 'google') return /^gemini|^gemma-3-(4b|12b|27b)/.test(name)
      if (vendor === 'mistralai') return modelSupportsVision('mistral', name)
      // Open-weight families, conservative: vision-language variants and known multimodal releases only.
      // Text-only models (llama-3.x, deepseek, gpt-oss, old kimi/glm, qwen3 without -vl) stay false.
      if (vendor === 'meta-llama') return /^llama-4/.test(name)
      // Image input listed for these in the models.dev mirror of OpenRouter's catalogue.
      if (vendor === 'qwen' && /^qwen3\.([5-9]|\d{2,})/.test(name)) return true
      if (vendor === 'z-ai') return /^glm-(\d+(\.\d+)?v|5\.\d+-flash)/.test(name)
      if (vendor === 'moonshotai') return /^kimi-k(2\.[5-9]|[3-9])/.test(name)
      return /(^|[-_/])vl([-_]|$)/.test(name)
    }
  }
}

/** System prompt. `name` is what the program matches on (English); `label` is shown to the athlete in their language. */
export function mealSystemPrompt(locale?: Locale | string | null): string {
  const lang = LANGUAGE_NAMES[isLocale(locale) ? locale : DEFAULT_LOCALE]
  return `You identify the food and drink in a meal so a program can look up its nutrition.
Return every distinct food as {name, label, grams, confidence}.
- name: a short generic food name in English, used for a table lookup. Always English, even when the athlete writes or speaks another language. No brands, no sentences. When the food is in this list, use that exact name: ${FOOD_PROMPT_NAMES.join(', ')}. Otherwise use the most common short English name (for example "sweet corn", "beef stew").
- label: the same food as the athlete would say it in ${lang}, short, lowercase unless a proper noun (for example "riz cuit", "cordon bleu de poulet"). Display only.
- grams: your best estimate of the edible weight eaten, in grams. When the athlete states a weight or quantity, convert it and use it. Name each dish the athlete lists; do not merge several foods into one item.
- confidence: 0 to 1, how sure you are of the food and the weight. Use below 0.6 when the portion is a guess or the food is hard to see.
Never output calories, macros or any nutrition value. Never invent foods that are not mentioned or visible.`
}

type GenerateFn = typeof generateObject

export interface IdentifyDeps {
  provider: AIProvider
  modelId: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: any
  /** Replaced in tests. */
  generate?: GenerateFn | ((args: Record<string, unknown>) => Promise<{ object: unknown }>)
}

/** Foods and grams from text and/or a photo. Throws MealAnalysisError. */
export async function identifyMeal(input: MealInput, deps: IdentifyDeps): Promise<MealItemInput[]> {
  const text = input.text?.trim()
  if (!text && !input.image) throw new MealAnalysisError('nothing_found', 'No text or image')
  if (input.image && !modelSupportsVision(deps.provider, deps.modelId)) {
    throw new MealAnalysisError('no_vision', `Model ${deps.provider}/${deps.modelId} cannot read images`)
  }
  const content: Array<Record<string, unknown>> = [
    { type: 'text', text: text ? `Meal description: ${text}` : 'Identify the foods in this meal photo.' },
  ]
  if (input.image) content.push({ type: 'image', image: input.image.bytes, mediaType: input.image.mediaType })

  let raw: unknown
  try {
    const gen = (deps.generate ?? generateObject) as (args: Record<string, unknown>) => Promise<{ object: unknown }>
    const res = await gen({
      model: deps.model,
      schema: identifiedMealSchema,
      system: mealSystemPrompt(input.locale),
      messages: [{ role: 'user', content }],
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(ANALYZE_TIMEOUT_MS),
    })
    raw = res.object
  } catch (e) {
    console.error('[nutrition/meal-analysis] model failed:', e instanceof Error ? e.message : String(e))
    throw new MealAnalysisError('model_failed', 'The model could not analyze the meal')
  }
  // Re-parse so extra fields (a model volunteering kcal or macros) are stripped whatever the caller returned.
  const parsed = identifiedMealSchema.safeParse(raw)
  if (!parsed.success) throw new MealAnalysisError('model_failed', 'The model returned an invalid answer')
  const items = parsed.data.items.map(({ name, grams, confidence, label }) => {
    const shown = sanitizeLabel(label)
    return shown ? { name, label: shown, grams, confidence } : { name, grams, confidence }
  })
  if (items.length === 0) throw new MealAnalysisError('nothing_found', 'No food identified')
  return items
}

/** The user's provider/model (their key first, then the system key). */
export async function resolveMealModel(userId: string): Promise<Omit<IdentifyDeps, 'generate'>> {
  const { settings, userApiKey } = await resolveUserAISettings(userId)
  const provider: AIProvider = settings?.ai_provider ?? 'openai'
  const modelId = settings?.ai_model ?? DEFAULT_MODELS[provider]
  return { provider, modelId, model: resolveModel(provider, modelId, userApiKey) }
}

/** Identify then compute macros in code. Items the table (and USDA) do not know come back unmatched. */
export async function analyzeMeal(userId: string, input: MealInput, deps?: IdentifyDeps): Promise<MealItem[]> {
  const identified = await identifyMeal(input, deps ?? (await resolveMealModel(userId)))
  return computeMealItems(identified)
}
