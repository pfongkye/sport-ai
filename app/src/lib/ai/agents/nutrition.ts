import { Agent } from '@mastra/core/agent'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, AIProvider, UserSettings } from '@/types/database'
import { buildNutritionTools } from '../tools/nutrition'
import { buildNutritionSystemPrompt } from '../prompts/nutrition'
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
    tools: buildNutritionTools(supabase, userId, timeZone),
  })
}

/** Runs the agent on one question and returns its short text answer (null when empty). */
export async function askNutritionAgent(agent: Agent, question: string): Promise<string | null> {
  const res = await agent.generate(question, { maxSteps: 4 })
  const text = typeof res.text === 'string' ? res.text.trim() : ''
  return text || null
}
