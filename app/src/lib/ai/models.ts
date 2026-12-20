import type { AIProvider } from '@/types/database'

// Client-safe (no server imports): the settings UI imports this file.

/** Provider → default model mapping */
export const DEFAULT_MODELS: Record<AIProvider, string> = {
  openai: 'gpt-4o',
  anthropic: 'claude-3-5-sonnet-20241022',
  google: 'gemini-1.5-pro',
  mistral: 'mistral-large-latest',
  openrouter: 'openai/gpt-4o-mini',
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
  // Free-form: any OpenRouter model id works; these are suggestions. Open-weight models are
  // usually much cheaper per token than closed ones, but pricing and tool/JSON support change:
  // check https://openrouter.ai/models (filter "tools" and "structured outputs") before relying on one.
  // Vision (meal photos) is only accepted for ids matched by modelSupportsVision.
  openrouter: [
    { id: 'openai/gpt-4o-mini', label: 'GPT-4o Mini (default)' },
    { id: 'openai/gpt-4o', label: 'GPT-4o' },
    { id: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet' },
    { id: 'google/gemini-2.0-flash-001', label: 'Gemini 2.0 Flash' },
    { id: 'mistralai/mistral-large', label: 'Mistral Large' },
    { id: 'qwen/qwen3-235b-a22b', label: 'Qwen3 235B A22B (open-weight, no photos)' },
    { id: 'qwen/qwen2.5-vl-72b-instruct', label: 'Qwen2.5 VL 72B (open-weight, photos)' },
    { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B (open-weight, no photos)' },
    { id: 'meta-llama/llama-4-maverick', label: 'Llama 4 Maverick (open-weight, photos)' },
    { id: 'deepseek/deepseek-chat-v3.1', label: 'DeepSeek V3.1 (open-weight, no photos)' },
    { id: 'openai/gpt-oss-120b', label: 'gpt-oss 120B (open-weight, no photos)' },
    { id: 'moonshotai/kimi-k2', label: 'Kimi K2 (open-weight, no photos)' },
    { id: 'z-ai/glm-4.6', label: 'GLM 4.6 (open-weight, no photos)' },
    { id: 'google/gemma-3-27b-it', label: 'Gemma 3 27B (open-weight, photos)' },
    { id: 'mistralai/mistral-small-3.2-24b-instruct', label: 'Mistral Small 3.2 24B (open-weight, photos)' },
  ],
}
