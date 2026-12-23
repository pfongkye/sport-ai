import { Agent } from '@mastra/core/agent'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Profile, UserSettings } from '@/types/database'
import type { ReadinessResult } from '@/types/activity'
import { buildCoachTools } from '../tools'
import type { RecipeCard } from '@/lib/nutrition/cards'
import { buildNutritionAgent, askNutritionAgent } from './nutrition'
import { buildAnalystAgent, askAnalystAgent } from './analyst'
import { buildHabitsAgent, askHabitsAgent } from './habits'
import { textWithTablesStream, type StreamChunk } from '../analyst/stream'
import { buildCoachSystemPrompt } from '../prompts/coach'
import { resolveModel, modelForRole } from '../provider'
import { localDateInTz } from '@/lib/plan/dates'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'
import { formatLocalDateTime } from '@/lib/activities/started-at'
import { loadActiveRace } from '@/lib/plan/active-race'
import { isLocale } from '@/lib/i18n/locales'
import { NO_FEATURES, type EnabledFeatures } from '@/lib/features/types'

interface BuildCoachAgentParams {
  supabase: SupabaseClient<Database>
  userId: string
  profile: Profile | null
  settings: UserSettings | null
  readiness: ReadinessResult | null
  /** User's decrypted API key — null means use system default */
  userApiKey: string | null
  /** Service-role client — required by the Strava tools (token decryption). */
  admin?: SupabaseClient<Database>
  /** Browser zone for this request (validated `tz` cookie), passed to the plan tools. */
  timeZone?: string | null
  /** Request locale (cookie / Accept-Language) used when the user has no saved language. */
  locale?: string | null
  /** Optional modules this athlete has (lib/features). Omitted means none: fail closed. */
  features?: EnabledFeatures
}

/**
 * Builds a CoachAgent scoped to the current user and request.
 * Injects typed tools and a context-aware system prompt.
 *
 * Streaming model note: the stack runs the AI SDK v5-era line
 * (`@ai-sdk/openai@4` etc. → a LanguageModelV2) with `@mastra/core@1.x`. Mastra
 * 1.x has a single standard streaming API — `agent.stream()` — for v5 models;
 * the old v1/v2 `stream()`/`streamLegacy()` ambiguity (and the detection shim
 * that lived here) is gone. `streamAgentText()` below just calls
 * `agent.stream()` directly. See AGENTS.md #33/#35 for the history.
 *
 * NOTE: MCP servers were intentionally NOT wired here. Typed tools (safe,
 * RLS-enforced, testable, deploy-anywhere) cover our needs, and stdio-based MCP
 * (uvx) can't run on Vercel. If open-ended stats/web/memory are needed later,
 * prefer adding typed tools or a remote (HTTP) MCP service. See AGENTS.md.
 */
export async function buildCoachAgent(params: BuildCoachAgentParams): Promise<Agent> {
  const { supabase, userId, profile, settings: savedSettings, readiness, userApiKey, admin, timeZone, locale } = params
  const features = params.features ?? NO_FEATURES
  // Nutrition cards and replies follow the saved language, else the request locale.
  const settings =
    savedSettings && !savedSettings.language && isLocale(locale) ? { ...savedSettings, language: locale } : savedSettings

  const { provider, modelId } = modelForRole(settings, 'coach')
  const model = resolveModel(provider, modelId, userApiKey)

  // The NutritionAgent is built on first use so chats that never ask about food pay nothing.
  // Not built at all when the athlete has no nutrition feature.
  const runNutritionAgent = (question: string, shownCards: RecipeCard[]) =>
    askNutritionAgent(
      buildNutritionAgent({ supabase, userId, settings, userApiKey, timeZone }),
      question,
      shownCards
    )
  // The run data analyst is built on first use too, so chats that never measure a run pay nothing.
  const runAnalyst = (question: string) =>
    askAnalystAgent(buildAnalystAgent({ supabase, userId, settings, userApiKey, timeZone, locale }), question)
  // The habits agent is built on first use too.
  const runHabits = (question: string) =>
    askHabitsAgent(buildHabitsAgent({ supabase, userId, settings, userApiKey, timeZone }), question)
  const tz = resolveAthleteTimeZone({ cookieTz: timeZone, settingsTz: settings?.timezone })
  const nowDate = new Date()
  const tools = buildCoachTools(supabase, userId, admin, tz, runNutritionAgent, settings?.language ?? locale, runAnalyst, settings?.units, runHabits, features)

  const activeRace = await loadActiveRace(supabase, userId)

  const instructions = buildCoachSystemPrompt({
    activeRace,
    profile,
    settings,
    readiness,
    today: localDateInTz(nowDate, tz),
    now: { time: formatLocalDateTime(nowDate.toISOString(), tz).slice(11), timeZone: tz },
    features,
  })

  return new Agent({
    id: 'CoachAgent',
    name: 'CoachAgent',
    instructions,
    model,
    tools,
  })
}

/**
 * Stream an agent reply as a text stream.
 *
 * Mastra 1.x exposes one standard streaming API, `agent.stream()`, for AI SDK
 * v5 models (our pinned `@ai-sdk/openai@4` etc.). It returns a
 * `MastraModelOutput` whose `.textStream` is an async iterable of string chunks,
 * which the chat and insight routes consume directly. (The old
 * `stream()`/`streamLegacy()` version-detection shim is gone — there is exactly
 * one correct method now that the stack is v5-only. See AGENTS.md #33/#35.)
 *
 * Options:
 *  - `options.withTables` (chat route): see the parameter doc.
 *  - `maxSteps: 6` lets the model continue past a tool call to a final text
 *    answer (Mastra's standard `stream()` accepts `maxSteps` directly; we use
 *    it rather than `stopWhen: stepCountIs(n)` because `stepCountIs` from our
 *    top-level `ai@7` yields a `StopCondition` whose generic shape doesn't match
 *    the one Mastra expects via its bundled `ai-v5` alias — `maxSteps` is the
 *    equivalent, type-clean option).
 *  - `onError` logs loop errors that would otherwise be INVISIBLE: a tool-call
 *    error (e.g. invalid tool arguments) ends the turn with empty text and no
 *    route-level exception — this log is how we catch it. Kept permanently;
 *    it's cheap and the one signal that surfaces silent failures.
 */
export async function streamAgentText(
  agent: Agent,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messages: any,
  /**
   * Chat only: also write the tables returned by askRunAnalyst into the text as fenced
   * `sportai-table` blocks (see lib/ai/analyst/table-block.ts). Other callers get plain text.
   */
  options: { withTables?: boolean } = {}
): Promise<{ textStream: AsyncIterable<string> }> {
  const result = await agent.stream(messages, {
    maxSteps: 6,
    onError: ({ error }: { error: Error | string }) => {
      console.error(
        '[ai/agent] stream onError:',
        error instanceof Error ? error.stack || error.message : String(error)
      )
    },
  })
  if (!options.withTables) return result
  return { textStream: textWithTablesStream(result.fullStream as unknown as AsyncIterable<StreamChunk>) }
}
