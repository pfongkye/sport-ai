import { describe, it, expect } from 'vitest'
import { friendlyApiError, friendlyErrorKey, friendlyNetworkError, isTranslatedApiMessage } from './friendly-error'
import { en } from './dictionaries/en'
import { fr } from './dictionaries/fr'

describe('friendlyErrorKey', () => {
  it.each([
    [401, 'error.session'],
    [403, 'error.session'],
    [404, 'error.notFound'],
    [429, 'error.tooMany'],
    [500, 'error.server'],
    [503, 'error.server'],
    [400, 'error.invalid'],
    [422, 'error.invalid'],
    [409, 'error.generic'],
    [0, 'error.network'],
    [null, 'error.network'],
    [undefined, 'error.network'],
  ])('status %s -> %s', (status, key) => {
    expect(friendlyErrorKey(status as number | null | undefined)).toBe(key)
  })
})

describe('friendlyApiError', () => {
  it('replaces raw English server text with a French message', () => {
    expect(friendlyApiError('fr', 401, 'Unauthorized')).toBe(fr['error.session'])
    expect(friendlyApiError('fr', 400, 'Invalid JSON body')).toBe(fr['error.invalid'])
    expect(friendlyApiError('fr', 503, 'Error 503')).toBe(fr['error.server'])
    expect(friendlyApiError('en', 500, 'AI is not configured')).toBe(en['error.server'])
  })

  it('keeps a translated api.* message in the active language', () => {
    expect(friendlyApiError('fr', 400, fr['api.noFiles'])).toBe(fr['api.noFiles'])
    expect(friendlyApiError('en', 400, en['api.distanceInvalid'])).toBe(en['api.distanceInvalid'])
  })

  it('does not trust an api message from the other language', () => {
    expect(friendlyApiError('fr', 400, en['api.noFiles'])).toBe(fr['error.invalid'])
  })

  it('uses the feature fallback only for statuses without a dedicated message', () => {
    expect(friendlyApiError('fr', 409, 'conflict', 'plan.moveFailed')).toBe(fr['plan.moveFailed'])
    expect(friendlyApiError('fr', 500, 'x', 'plan.moveFailed')).toBe(fr['error.server'])
    expect(friendlyApiError('fr', 418, undefined)).toBe(fr['error.generic'])
  })

  it('maps exceptions to the network message', () => {
    expect(friendlyNetworkError('fr')).toBe(fr['error.network'])
    expect(friendlyNetworkError('en')).toBe(en['error.network'])
  })
})

describe('isTranslatedApiMessage', () => {
  it('rejects non strings, empty values and unknown text', () => {
    expect(isTranslatedApiMessage(undefined, 'en')).toBe(false)
    expect(isTranslatedApiMessage('', 'en')).toBe(false)
    expect(isTranslatedApiMessage('Unauthorized', 'en')).toBe(false)
  })
})

describe('dictionaries', () => {
  it('give every friendly error key a non technical message in both languages', () => {
    for (const k of Object.keys(en).filter((k) => k.startsWith('error.')) as (keyof typeof en)[]) {
      expect(fr[k]).toBeTruthy()
      expect(en[k]).not.toMatch(/HTTP|\b\d{3}\b|JSON|exception|Unauthorized/i)
      expect(fr[k]).not.toMatch(/HTTP|\b\d{3}\b|JSON|exception|Unauthorized/i)
    }
  })
})
