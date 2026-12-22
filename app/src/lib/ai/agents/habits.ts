import { Agent } from '@mastra/core/agent'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { Database, UserSettings } from '@/types/database'
import { buildHabitsTools } from '../tools/habits'
import { buildHabitsSystemPrompt, buildReplanPrompt } from '../prompts/habits'
import { resolveModel, modelForRole } from '../provider'
import { localDateInTz } from '@/lib/plan/dates'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'
import { CHANGES } from '@/lib/plan/replan-rules'
import type { ReplanProposer } from '@/lib/plan/replan'

interface BuildHabitsAgentParams {
  supabase: SupabaseClient<Database>
  userId: string
  settings: UserSettings | null
  /** User's decrypted API key; null means use the system default. */
  userApiKey: string | null
  timeZone?: string | null
}

/**
 * Builds the HabitsAgent (role 'habits'): learns patterns from saved sessions and recommends or
 * replans using form, weather and constraints. Same per-request pattern as buildNutritionAgent.
 */
export function buildHabitsAgent(params: BuildHabitsAgentParams): Agent {
  const { supabase, userId, settings, userApiKey, timeZone } = params
  const { provider, modelId } = modelForRole(settings, 'habits')
  const model = resolveModel(provider, modelId, userApiKey)
  const tz = resolveAthleteTimeZone({ cookieTz: timeZone, settingsTz: settings?.timezone })
  return new Agent({
    id: 'HabitsAgent',
    name: 'HabitsAgent',
    instructions: buildHabitsSystemPrompt({
      today: localDateInTz(new Date(), tz),
      locale: settings?.language,
    }),
    model,
    tools: buildHabitsTools(supabase, userId, tz),
  })
}

/**
 * The structured proposal. Loose on purpose (gotcha #36: nullable instead of optional, no strict mode):
 * every field is validated again by `validateProposal`. No time-of-day: it is not stored anywhere.
 */
export const replanProposalSchema = z.object({
  summary: z.string().describe('Two or three sentences for the athlete.'),
  sessions: z
    .array(
      z.object({
        sessionId: z.string(),
        change: z.enum(CHANGES),
        newDate: z.string().nullable().describe('YYYY-MM-DD, only for change=move.'),
        targetDistanceM: z
          .number()
          .nullable()
          .describe('Only for change=shorten, smaller than the plan.'),
        targetDurationS: z
          .number()
          .nullable()
          .describe('Only for change=shorten, smaller than the plan.'),
        reason: z.string().describe('One short sentence.'),
      })
    )
    .max(20),
})

/** Proposer used by the replan route: one structured call, tools available but the data is already in the prompt. */
export function agentProposer(agent: Agent): ReplanProposer {
  return async (ctx, input) => {
    const res = await agent.generate(buildReplanPrompt(ctx, input), {
      maxSteps: 4,
      structuredOutput: { schema: replanProposalSchema },
    })
    const parsed = replanProposalSchema.safeParse(res.object)
    if (!parsed.success) throw new Error('The habits agent returned an unusable proposal.')
    return { summary: parsed.data.summary, items: parsed.data.sessions }
  }
}

/** Free-text answer for the coach tool ("what should I run this weekend?"). Null when empty. */
export async function askHabitsAgent(agent: Agent, question: string): Promise<string | null> {
  const res = await agent.generate(question, { maxSteps: 6 })
  const text = typeof res.text === 'string' ? res.text.trim() : ''
  return text || null
}
