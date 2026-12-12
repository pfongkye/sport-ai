import { Agent } from '@mastra/core/agent'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, AIProvider, UserSettings } from '@/types/database'
import { buildAnalystTools } from '../tools/analyst'
import { buildAnalystSystemPrompt } from '../prompts/analyst'
import { resolveModel } from '../provider'
import { localDateInTz } from '@/lib/plan/dates'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'
import { DEFAULT_LOCALE, isLocale } from '@/lib/i18n/locales'
import { asAnalystTable, encodeTableBlock } from '../analyst/table-block'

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
 * Builds the run data analyst for the current user and request. It has its own
 * instructions and its own tools (lib/ai/tools/analyst.ts) and does not share the coach's.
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

/** Minimal shape of the chunks we read from Mastra's `fullStream`. */
interface StreamChunk {
  type: string
  payload?: { text?: string; result?: unknown; isError?: boolean }
}

/**
 * Turn the agent's full stream into the chat text stream: the model's text, plus a table
 * block each time a tool returns a table. The table comes from the tool result, never from
 * the model's text, so the numbers shown are exactly the computed ones.
 */
export async function* analystTextStream(fullStream: AsyncIterable<StreamChunk>): AsyncGenerator<string> {
  for await (const chunk of fullStream) {
    if (chunk.type === 'text-delta' && typeof chunk.payload?.text === 'string') {
      yield chunk.payload.text
    } else if (chunk.type === 'tool-result' && !chunk.payload?.isError) {
      const table = asAnalystTable((chunk.payload?.result as { table?: unknown } | undefined)?.table)
      if (table) yield encodeTableBlock(table)
    }
  }
}

/** Run the analyst on the conversation and return a text stream (with table blocks). */
export async function streamAnalystText(
  agent: Agent,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messages: any
): Promise<{ textStream: AsyncIterable<string> }> {
  const result = await agent.stream(messages, {
    maxSteps: 8,
    onError: ({ error }: { error: Error | string }) => {
      console.error('[ai/analyst] stream onError:', error instanceof Error ? error.stack || error.message : String(error))
    },
  })
  return { textStream: analystTextStream(result.fullStream as unknown as AsyncIterable<StreamChunk>) }
}
