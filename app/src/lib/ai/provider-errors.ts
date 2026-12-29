import { NextResponse } from 'next/server'
import { apiError, apiT } from '@/lib/i18n/api-error'
import type { DictKey } from '@/lib/i18n/dictionaries/en'

/**
 * Turns an AI provider failure into a plain explanation for the athlete. The usage limit in the admin portal
 * fails open (see `usage-limit.ts`), so when the portal cannot stop a request, the provider's own quota,
 * credit and rate limits are the last guard. Their errors must say what happened and who can fix it, not
 * show a raw exception.
 */
export type ProviderErrorKind = 'auth' | 'quota' | 'rate_limit' | 'model' | 'unavailable' | 'unknown'

const KEYS: Record<ProviderErrorKind, DictKey> = {
  auth: 'api.aiProviderAuth',
  quota: 'api.aiProviderQuota',
  rate_limit: 'api.aiProviderRateLimit',
  model: 'api.aiProviderModel',
  unavailable: 'api.aiProviderUnavailable',
  unknown: 'api.aiProviderFailed',
}

type Loose = {
  statusCode?: unknown
  status?: unknown
  responseBody?: unknown
  message?: unknown
  code?: unknown
  cause?: unknown
  lastError?: unknown
}

/** Walks the error, its `cause` and the AI SDK retry `lastError` (3 levels at most). */
function chain(err: unknown): Loose[] {
  const out: Loose[] = []
  let cur: unknown = err
  for (let i = 0; i < 3 && cur && typeof cur === 'object'; i++) {
    const e = cur as Loose
    out.push(e)
    cur = e.lastError ?? e.cause
  }
  return out
}

const numeric = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function classifyProviderError(err: unknown): { kind: ProviderErrorKind; status: number | null } {
  const parts = chain(err)
  const status = parts.map((p) => numeric(p.statusCode) ?? numeric(p.status)).find((s) => s !== null) ?? null
  const text = parts
    .flatMap((p) => [typeof p.responseBody === 'string' ? p.responseBody : '', typeof p.message === 'string' ? p.message : '', typeof p.code === 'string' ? p.code : ''])
    .join(' ')
    .slice(0, 4000)

  if (status === 402 || /insufficient_quota|exceeded your current quota|out of credits?|insufficient credits?|billing|payment required|credit balance/i.test(text)) {
    return { kind: 'quota', status }
  }
  if (status === 401 || status === 403 || /invalid[_ ]api[_ ]key|incorrect api key|api key (not valid|is invalid)|unauthorized/i.test(text)) {
    return { kind: 'auth', status }
  }
  if (status === 429 || /rate[_ ]limit|too many requests/i.test(text)) return { kind: 'rate_limit', status }
  if (status === 404 || (status === 400 && /model/i.test(text) && /(not found|does not exist|unknown|not supported|invalid)/i.test(text))) {
    return { kind: 'model', status }
  }
  if ((status !== null && status >= 500) || /ECONNRESET|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|fetch failed|timed? ?out|aborted/i.test(text)) {
    return { kind: 'unavailable', status }
  }
  return { kind: 'unknown', status }
}

/** Logs kind and status only (never the body, which can echo the prompt or a key) and answers with a clear message. */
export async function providerErrorResponse(err: unknown, label: string): Promise<NextResponse> {
  const { kind, status } = classifyProviderError(err)
  console.error(`[ai] provider error in ${label}`, { kind, status })
  return apiError(KEYS[kind], kind === 'rate_limit' ? 429 : 502, { code: `provider_${kind}` })
}

/** The same message as plain text, for an error that happens after the response has started streaming. */
export async function providerErrorText(err: unknown, label: string): Promise<string> {
  const { kind, status } = classifyProviderError(err)
  console.error(`[ai] provider error in ${label}`, { kind, status })
  return apiT(KEYS[kind])
}
