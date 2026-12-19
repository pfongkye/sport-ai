import { Agent } from '@mastra/core/agent'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, AIProvider, UserSettings } from '@/types/database'
import { buildNutritionTools } from '../tools/nutrition'
import { buildNutritionSystemPrompt } from '../prompts/nutrition'
import type { RecipeCard } from '@/lib/nutrition/cards'
import { resolveModel } from '../provider'
import { localDateInTz } from '@/lib/plan/dates'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'

interface BuildNutritionAgentParams {
  supabase: SupabaseClient<Database>
  userId: string
  settings: UserSettings | null
  /** User's decrypted API key; null means use the system default. */
  userApiKey: string | null
  timeZone?: string | null
}

/**
 * Builds the NutritionAgent for the current user and request. Same per-request
 * pattern as buildCoachAgent. The model only picks and adapts recipes inside
 * the deterministic fueling target (see lib/nutrition/service.ts).
 */
export function buildNutritionAgent(params: BuildNutritionAgentParams): Agent {
  const { supabase, userId, settings, userApiKey, timeZone } = params
  const provider: AIProvider = settings?.ai_provider ?? 'openai'
  const modelId = settings?.ai_model ?? 'gpt-4o'
  const model = resolveModel(provider, modelId, userApiKey)
  const today = localDateInTz(
    new Date(),
    resolveAthleteTimeZone({ cookieTz: timeZone, settingsTz: settings?.timezone })
  )
  return new Agent({
    id: 'NutritionAgent',
    name: 'NutritionAgent',
    instructions: buildNutritionSystemPrompt({ today, locale: settings?.language }),
    model,
    // No searchRecipes: the cards are chosen once by the engine and passed in the prompt,
    // so the note cannot describe a different set of recipes than the one rendered.
    tools: (({ getDayFuelingTarget, saveLike, logMeal, getIntakeSoFar }) => ({
      getDayFuelingTarget,
      saveLike,
      logMeal,
      getIntakeSoFar,
    }))(
      buildNutritionTools(supabase, userId, timeZone, settings?.language)
    ),
  })
}

/** Prompt block listing the cards the app is about to render. */
export function formatShownCards(cards: RecipeCard[]): string {
  if (cards.length === 0) return 'Recipe cards shown to the athlete: none.'
  const lines = cards.map((c) => {
    const m = c.macros
    const missing = c.missingIngredients?.length ? `; missing: ${c.missingIngredients.join(', ')}` : ''
    return `- [${c.slot}] ${c.title} (${m.kcal} kcal, ${m.carbs_g} g carbs, ${m.protein_g} g protein, ${m.fat_g} g fat)${missing}`
  })
  return `Recipe cards shown to the athlete:\n${lines.join('\n')}`
}

/**
 * Runs the agent on one question and the cards already chosen, and returns its short
 * text answer (null when empty).
 */
export async function askNutritionAgent(
  agent: Agent,
  question: string,
  shownCards: RecipeCard[] = []
): Promise<string | null> {
  const res = await agent.generate(`${question}\n\n${formatShownCards(shownCards)}`, { maxSteps: 4 })
  const text = typeof res.text === 'string' ? res.text.trim() : ''
  return text || null
}
