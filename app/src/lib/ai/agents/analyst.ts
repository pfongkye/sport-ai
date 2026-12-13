import { Agent } from '@mastra/core/agent'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, AIProvider, UserSettings } from '@/types/database'
import { buildAnalystTools } from '../tools/analyst'
import { buildAnalystSystemPrompt } from '../prompts/analyst'
import { resolveModel } from '../provider'
import { localDateInTz } from '@/lib/plan/dates'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'
import { DEFAULT_LOCALE, isLocale } from '@/lib/i18n/locales'
import type { AnalystTable } from '../analyst/table-block'
import { contextFromResults, tablesFromResult, type StreamChunk } from '../analyst/stream'
import type { AnalysisContext } from '../analyst/table-block'

interface BuildAnalystAgentParams {
  supabase: SupabaseClient<Database>
  userId: string
  settings: UserSettings | null
  /** User's decrypted API key; null means use the system default. */
  userApiKey: string | null
  timeZone?: string | null
  /** Request locale, used when the user has no saved language. */
  locale?: string | null
}

/**
 * Builds the run data analyst sub-agent for the current user and request. It has its own
 * instructions and its own tools (lib/ai/tools/analyst.ts). The coach calls it through the
 * askRunAnalyst tool; the athlete never talks to it directly.
 */
export function buildAnalystAgent(params: BuildAnalystAgentParams): Agent {
  const { supabase, userId, settings, userApiKey, timeZone, locale } = params
  const language = isLocale(settings?.language) ? settings.language : isLocale(locale) ? locale : DEFAULT_LOCALE
  const tz = resolveAthleteTimeZone({ cookieTz: timeZone, settingsTz: settings?.timezone })
  const units = settings?.units ?? 'metric'

  const provider: AIProvider = settings?.ai_provider ?? 'openai'
  const modelId = settings?.ai_model ?? 'gpt-4o'

  return new Agent({
    id: 'AnalystAgent',
    name: 'AnalystAgent',
    instructions: buildAnalystSystemPrompt({
      today: localDateInTz(new Date(), tz),
      timeZone: tz,
      units,
      language,
    }),
    model: resolveModel(provider, modelId, userApiKey),
    tools: buildAnalystTools(supabase, userId, { locale: language, units, timeZone: tz }),
  })
}

/** The analyst's answer to one question, with the tables its tools produced. */
export interface AnalystAnswer {
  answer: string
  tables: AnalystTable[]
  /** Tables beyond MAX_TABLES_PER_ANSWER that were not kept. */
  tablesDropped: number
  /** Set when the analyst could not go on without a decision from the athlete (needsClarification). */
  clarification?: { question: string; options: string[] } | null
  /** Runs and laps the analysis used, for follow-up questions. */
  context?: AnalysisContext
}

/** One question rarely needs more. A run of tool calls that guesses lengths would otherwise flood the chat. */
export const MAX_TABLES_PER_ANSWER = 4

/**
 * Run the analyst on one self-contained question (called by the coach through askRunAnalyst).
 * Collects the analyst's text and every table its tools returned, in order.
 */
export async function askAnalystAgent(agent: Agent, question: string): Promise<AnalystAnswer> {
  const result = await agent.stream([{ role: 'user', content: question }], {
    maxSteps: 8,
    onError: ({ error }: { error: Error | string }) => {
      console.error('[ai/analyst] stream onError:', error instanceof Error ? error.stack || error.message : String(error))
    },
  })
  let answer = ''
  let clarification: AnalystAnswer['clarification'] = null
  const tables: AnalystTable[] = []
  const results: unknown[] = []
  for await (const chunk of result.fullStream as unknown as AsyncIterable<StreamChunk>) {
    if (chunk.type === 'text-delta' && typeof chunk.payload?.text === 'string') answer += chunk.payload.text
    else if (chunk.type === 'tool-result' && !chunk.payload?.isError) {
      const res = chunk.payload?.result as { error?: string; question?: string; options?: string[] } | undefined
      if (res?.error === 'needs_clarification' && typeof res.question === 'string' && res.question) {
        clarification = { question: res.question, options: Array.isArray(res.options) ? res.options : [] }
      }
      tables.push(...tablesFromResult(chunk.payload?.result))
      results.push(chunk.payload?.result)
    }
  }
  const kept = tables.slice(0, MAX_TABLES_PER_ANSWER)
  return { answer: answer.trim(), tables: kept, tablesDropped: tables.length - kept.length, clarification, context: contextFromResults(results) }
}
