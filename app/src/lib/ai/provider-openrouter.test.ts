import { describe, it, expect, vi, afterEach } from 'vitest'
import { resolveModel } from './provider'
import { embeddingUserKey, embedText } from './embeddings'
import { modelSupportsVision } from '@/lib/nutrition/meal-analysis'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function callAndCapture(model: ReturnType<typeof resolveModel>) {
  const fetchMock = vi.fn(async () => new Response('{}', { status: 500 }))
  vi.stubGlobal('fetch', fetchMock)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (model as any)
    .doGenerate({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] })
    .catch(() => undefined)
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  return { url: String(url), headers: new Headers(init.headers) }
}

describe('resolveModel openrouter', () => {
  it('calls the OpenRouter chat completions endpoint with the user key', async () => {
    const { url, headers } = await callAndCapture(resolveModel('openrouter', 'openai/gpt-4o-mini', 'or-user-key'))
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(headers.get('authorization')).toBe('Bearer or-user-key')
  })
  it('defaults to a current cost-effective model, keeping the older id usable', async () => {
    const { DEFAULT_MODELS, AVAILABLE_MODELS } = await import('./models')
    expect(DEFAULT_MODELS.openrouter).toBe('mistralai/mistral-small-2603')
    expect(AVAILABLE_MODELS.openrouter.map((m) => m.id)).toContain('openai/gpt-4o-mini')
  })
  it('falls back to OPENROUTER_API_KEY, never to OPENAI_API_KEY', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'or-system')
    vi.stubEnv('OPENAI_API_KEY', 'sk-openai')
    const { headers } = await callAndCapture(resolveModel('openrouter', 'x/y', null))
    expect(headers.get('authorization')).toBe('Bearer or-system')
  })
})

describe('resolveModel openai system fallback', () => {
  it('uses the system OPENAI_API_KEY when the athlete has no key', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-system')
    const { url, headers } = await callAndCapture(resolveModel('openai', 'gpt-4o', null))
    expect(url).toContain('api.openai.com')
    expect(headers.get('authorization')).toBe('Bearer sk-system')
  })
  it('prefers the athlete key over the system key', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-system')
    const { headers } = await callAndCapture(resolveModel('openai', 'gpt-4o', 'sk-user'))
    expect(headers.get('authorization')).toBe('Bearer sk-user')
  })
})

describe('embeddings never receive a non-OpenAI user key', () => {
  it('embeddingUserKey only passes the key for OpenAI', () => {
    expect(embeddingUserKey('openai', 'k')).toBe('k')
    expect(embeddingUserKey(undefined, 'k')).toBe('k')
    for (const p of ['openrouter', 'anthropic', 'google', 'mistral']) expect(embeddingUserKey(p, 'k')).toBeNull()
  })
  it('an OpenRouter key never reaches api.openai.com', async () => {
    vi.stubEnv('OPENAI_API_KEY', '')
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const vec = await embedText('hello', embeddingUserKey('openrouter', 'or-secret'))
    expect(vec).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('uses the system OpenAI key for an OpenRouter athlete, not their own key', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-system')
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ embedding: [1] }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await embedText('hello', embeddingUserKey('openrouter', 'or-secret'))
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer sk-system')
  })
})

describe('modelSupportsVision openrouter', () => {
  it('judges by vendor and model', () => {
    expect(modelSupportsVision('openrouter', 'openai/gpt-4o-mini')).toBe(true)
    expect(modelSupportsVision('openrouter', 'anthropic/claude-3.5-sonnet')).toBe(true)
    expect(modelSupportsVision('openrouter', 'google/gemini-2.0-flash-001')).toBe(true)
    expect(modelSupportsVision('openrouter', 'meta-llama/llama-3-8b')).toBe(false)
    expect(modelSupportsVision('openrouter', 'gpt-4o')).toBe(false)
  })
  it('accepts open-weight vision families', () => {
    for (const id of [
      'qwen/qwen2.5-vl-72b-instruct',
      'qwen/qwen3-vl-235b-a22b-instruct',
      'meta-llama/llama-4-maverick',
      'google/gemma-3-27b-it',
      'mistralai/mistral-small-3.2-24b-instruct',
      'mistralai/pixtral-large-2411',
    ]) {
      expect(modelSupportsVision('openrouter', id), id).toBe(true)
    }
  })
  it('keeps text-only open-weight models false', () => {
    for (const id of [
      'qwen/qwen3-235b-a22b',
      'meta-llama/llama-3.3-70b-instruct',
      'deepseek/deepseek-chat-v3.1',
      'openai/gpt-oss-120b',
      'moonshotai/kimi-k2',
      'z-ai/glm-4.6',
      'google/gemma-2-9b-it',
      'google/gemma-3-1b-it',
    ]) {
      expect(modelSupportsVision('openrouter', id), id).toBe(false)
    }
  })
})
