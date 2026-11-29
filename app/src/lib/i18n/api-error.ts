import { NextResponse } from 'next/server'
import { getLocale } from './server'
import { makeT, type TranslateParams } from './translate'
import type { DictKey } from './dictionaries/en'
import type { Locale } from './locales'

/** Request locale for API routes. Falls back to English outside a request scope. */
export async function apiLocale(): Promise<Locale> {
  try {
    return await getLocale()
  } catch {
    return 'en'
  }
}

/** Translate a user-visible API message using the request locale. */
export async function apiT(key: DictKey, params?: TranslateParams): Promise<string> {
  return makeT(await apiLocale())(key, params)
}

/**
 * `{ error: <translated message> }` JSON response. Status codes and any extra
 * machine-readable fields stay the caller's responsibility (pass them in `extra`).
 */
export async function apiError(
  key: DictKey,
  status: number,
  extra?: Record<string, unknown>
): Promise<NextResponse> {
  return NextResponse.json({ error: await apiT(key), ...extra }, { status })
}
