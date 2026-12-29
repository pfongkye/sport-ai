import type { AIProvider } from '@/types/database'
import type { EnabledFeatures, Feature } from '@/lib/features/types'

// Client-safe (no server imports): the settings UI imports this file.

/** Provider → default model mapping */
export const DEFAULT_MODELS: Record<AIProvider, string> = {
  openai: 'gpt-4o',
  anthropic: 'claude-3-5-sonnet-20241022',
  google: 'gemini-1.5-pro',
  mistral: 'mistral-large-latest',
  openrouter: 'mistralai/mistral-small-2603',
}

/** All available models per provider */
export const AVAILABLE_MODELS: Record<AIProvider, { id: string; label: string }[]> = {
  openai: [
    { id: 'gpt-4o', label: 'GPT-4o' },
    { id: 'gpt-4o-mini', label: 'GPT-4o Mini (faster, cheaper)' },
    { id: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
  ],
  anthropic: [
    { id: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet' },
    { id: 'claude-3-5-haiku-20241022', label: 'Claude 3.5 Haiku (faster)' },
    { id: 'claude-3-opus-20240229', label: 'Claude 3 Opus' },
  ],
  google: [
    { id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' },
    { id: 'gemini-1.5-flash', label: 'Gemini 1.5 Flash (faster)' },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
  ],
  mistral: [
    { id: 'mistral-large-latest', label: 'Mistral Large' },
    { id: 'mistral-small-latest', label: 'Mistral Small (faster)' },
  ],
  // Free-form: any OpenRouter model id works; these are suggestions. Ids, prices and capabilities
  // (tools, structured output, image input) were checked against the models.dev mirror of OpenRouter's
  // catalogue (anomalyco/models.dev) when this list was written, NOT on openrouter.ai (unreachable then).
  // Check https://openrouter.ai/models (filter "tools" and "structured outputs") before relying on one.
  // Vision (meal photos) is only accepted for ids matched by modelSupportsVision.
  openrouter: [
    { id: 'mistralai/mistral-small-2603', label: 'Mistral Small 4 (default, photos)' },
    { id: 'openai/gpt-5.4-nano', label: 'GPT-5.4 Nano (photos)' },
    { id: 'openai/gpt-5-mini', label: 'GPT-5 Mini (photos)' },
    { id: 'google/gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (photos)' },
    { id: 'google/gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (photos)' },
    { id: 'qwen/qwen3.8-flash', label: 'Qwen3.8 Flash (open-weight, photos)' },
    { id: 'z-ai/glm-5.3-flash', label: 'GLM 5.3 Flash (open-weight, photos)' },
    { id: 'deepseek/deepseek-v4-flash', label: 'DeepSeek V4 Flash (open-weight, no photos)' },
    { id: 'openai/gpt-oss-120b', label: 'gpt-oss 120B (open-weight, no photos)' },
    { id: 'qwen/qwen3-vl-235b-a22b-instruct', label: 'Qwen3 VL 235B A22B (open-weight, photos)' },
    { id: 'meta-llama/llama-4-maverick', label: 'Llama 4 Maverick (open-weight, photos)' },
    { id: 'moonshotai/kimi-k2.6', label: 'Kimi K2.6 (open-weight, photos)' },
    { id: 'anthropic/claude-haiku-4.5', label: 'Claude Haiku 4.5 (photos)' },
    { id: 'openai/gpt-5.4-mini', label: 'GPT-5.4 Mini (photos)' },
    { id: 'openai/gpt-4o-mini', label: 'GPT-4o Mini (older, still works)' },
  ],
}

/** The places a model is chosen. Each can override the provider's model (same provider, same key). */
export const AI_ROLES = ['coach', 'analyst', 'nutrition', 'meal', 'habits'] as const
export type AIRole = (typeof AI_ROLES)[number]

/** Roles that belong to an optional module. The others (coach, analyst, habits) are always available. */
const ROLE_FEATURE: Partial<Record<AIRole, Feature>> = { nutrition: 'nutrition', meal: 'nutrition' }

/** The roles an athlete can configure: the always-on ones plus those of the modules they have. */
export function rolesForFeatures(features: EnabledFeatures): AIRole[] {
  return AI_ROLES.filter((r) => {
    const f = ROLE_FEATURE[r]
    return !f || features[f]
  })
}

/** `user_settings` column holding the optional override of each role (NULL = use the default model). */
export const ROLE_COLUMNS = {
  coach: 'ai_model_coach',
  analyst: 'ai_model_analyst',
  nutrition: 'ai_model_nutrition',
  meal: 'ai_model_meal',
  habits: 'ai_model_habits',
} as const satisfies Record<AIRole, string>

type RoleSettings = Partial<{
  ai_model_chosen: boolean | null
  ai_provider: AIProvider | null
  ai_model: string | null
  ai_model_coach: string | null
  ai_model_analyst: string | null
  ai_model_nutrition: string | null
  ai_model_meal: string | null
  ai_model_habits: string | null
}>

/**
 * Provider and model id for a role: the role override when set, else the athlete's model, else the
 * provider default. Overrides always use the saved provider (and its key).
 */
export function modelForRole(
  settings: RoleSettings | null | undefined,
  role: AIRole
): { provider: AIProvider; modelId: string } {
  const provider: AIProvider = settings?.ai_provider ?? 'openai'
  const override = settings?.[ROLE_COLUMNS[role]]?.trim()
  return { provider, modelId: override || settings?.ai_model || DEFAULT_MODELS[provider] }
}

/** Model ids set by an admin per provider: `default` replaces `ai_model`, a role key replaces that role's model. */
export type DefaultModelKey = 'default' | AIRole
export const DEFAULT_MODEL_KEYS: readonly DefaultModelKey[] = ['default', ...AI_ROLES]
export type AdminDefaultModels = Partial<Record<AIProvider, Partial<Record<DefaultModelKey, string>>>>

/**
 * Applies the admin's default models to an athlete who never chose their own settings.
 * `ai_model_chosen` (migration 034) is the record: the app sets it when the athlete saves their AI settings,
 * even with the default model, so a deliberate choice is never overridden. An athlete who chose keeps their
 * model and every role default is skipped. Role columns the athlete left empty take the admin's role default.
 * Before migration 034 the column is absent: then "never chose" is guessed from the saved `ai_model` still
 * being the built-in default of the provider. Pure, never mutates its input.
 */
export function applyAdminDefaults<T extends RoleSettings>(settings: T, defaults: AdminDefaultModels): T {
  const provider: AIProvider = settings.ai_provider ?? 'openai'
  const d = defaults[provider]
  if (!d) return settings
  const chosen =
    typeof settings.ai_model_chosen === 'boolean'
      ? settings.ai_model_chosen
      : (settings.ai_model ?? DEFAULT_MODELS[provider]) !== DEFAULT_MODELS[provider]
  if (chosen) return settings
  const out: T = { ...settings }
  if (d.default) out.ai_model = d.default
  for (const role of AI_ROLES) {
    const column = ROLE_COLUMNS[role]
    if (!out[column]?.trim() && d[role]) out[column] = d[role]
  }
  return out
}

/** Suggestions for a role. Meal photos need image input, so on OpenRouter only the ids flagged "photos" are listed. */
export function suggestionsForRole(provider: AIProvider, role: AIRole) {
  const all = AVAILABLE_MODELS[provider]
  return role === 'meal' && provider === 'openrouter'
    ? all.filter((m) => m.label.includes('photos') && !m.label.includes('no photos'))
    : all
}

/** Model label for the suggestions list. Without the meal feature the "photos" hints mean nothing, so they are dropped. */
export function modelLabel(label: string, mealAnalysis: boolean): string {
  if (mealAnalysis) return label
  return label.replace(/\s*\((?:no )?photos\)/, '').replace(/,\s*(?:no )?photos\)/, ')')
}
