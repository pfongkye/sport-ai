import type { DictKey } from './dictionaries/en'
import type { Locale } from './locales'
import { getDictionary, makeT } from './translate'

/**
 * Map an HTTP status to a plain-language message key. `null` or `0` means the
 * request never got an answer (offline, DNS, aborted).
 */
export function friendlyErrorKey(status: number | null | undefined): DictKey {
  if (!status) return 'error.network'
  if (status === 401 || status === 403) return 'error.session'
  if (status === 404) return 'error.notFound'
  if (status === 429) return 'error.tooMany'
  if (status >= 500) return 'error.server'
  if (status === 400 || status === 422) return 'error.invalid'
  return 'error.generic'
}

/**
 * True when `message` is one of the already translated `api.*` messages of
 * `locale` (the ones the server sends through apiError). Anything else coming
 * from an API (raw English, exception text, zod text) is not user-safe.
 */
export function isTranslatedApiMessage(message: unknown, locale: Locale): message is string {
  if (typeof message !== 'string' || !message) return false
  const dict = getDictionary(locale)
  return Object.keys(dict).some((k) => k.startsWith('api.') && dict[k as DictKey] === message)
}

/**
 * The message to show for a failed API call. A translated server message is
 * kept (it is specific and already in the user's language). Everything else is
 * replaced by a friendly message chosen from the HTTP status. For statuses
 * without a dedicated message, `fallbackKey` (a feature-specific message) wins
 * over the generic one.
 */
export function friendlyApiError(
  locale: Locale,
  status: number | null | undefined,
  serverMessage?: unknown,
  fallbackKey?: DictKey
): string {
  if (isTranslatedApiMessage(serverMessage, locale)) return serverMessage
  const key = friendlyErrorKey(status)
  return makeT(locale)(key === 'error.generic' && fallbackKey ? fallbackKey : key)
}

/** Message for a thrown error (network failure, JSON/parse crash). Never shows exception text. */
export function friendlyNetworkError(locale: Locale): string {
  return makeT(locale)('error.network')
}
