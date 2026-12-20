export type KeyCheck = 'valid' | 'rejected' | 'unavailable'

const URL_ = 'https://openrouter.ai/api/v1/auth/key'

/**
 * Asks OpenRouter whether a key is accepted. 2xx is valid, 401/403 rejected. Network errors,
 * timeouts, 429, 5xx and redirects are "unavailable" so an outage never blocks saving.
 * The key only goes to openrouter.ai over https and is never logged.
 */
export async function verifyOpenRouterKey(apiKey: string): Promise<KeyCheck> {
  try {
    const res = await fetch(URL_, {
      headers: { Authorization: `Bearer ${apiKey}` },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    if (res.status >= 200 && res.status < 300) return 'valid'
    if (res.status === 401 || res.status === 403) return 'rejected'
    return 'unavailable'
  } catch {
    return 'unavailable'
  }
}
