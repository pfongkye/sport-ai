import { createHash } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { fr } from '@/lib/i18n/dictionaries/fr'
import { CONSENT_BOUND_METRICS, HEALTH_CONSENT_VERSION } from './consent'

/** SHA-256 of the consent texts (en then fr) for each version. A new text needs a new version and a new line here. */
const TEXT_HASH: Record<string, string> = {
  '2026-12': '74961f7895a7691a5cb4d8e6f00c6eab03a7b6a8c394efb53ff684b166e5a91f',
}

/** The strings the athlete agrees to: titles, texts and grant labels. Buttons and messages are not part of the text. */
const CONSENT_TEXT_KEYS = [
  'athleteSettings.consent.aiGrant',
  'athleteSettings.consent.aiText',
  'athleteSettings.consent.aiTitle',
  'athleteSettings.consent.healthGrant',
  'athleteSettings.consent.healthText',
  'athleteSettings.consent.healthTitle',
] as const

function consentTextHash(): string {
  const h = createHash('sha256')
  for (const dict of [en, fr]) {
    for (const key of CONSENT_TEXT_KEYS) {
      h.update(`${key}=${dict[key]}\n`)
    }
  }
  return h.digest('hex')
}

describe('consent version', () => {
  it('is tied to the consent text: changing the text without a new version fails', () => {
    expect(TEXT_HASH[HEALTH_CONSENT_VERSION], 'add a hash for the new version').toBeDefined()
    expect(consentTextHash()).toBe(TEXT_HASH[HEALTH_CONSENT_VERSION])
  })

  it('fits the column check (1 to 50 characters)', () => {
    expect(HEALTH_CONSENT_VERSION.length).toBeGreaterThanOrEqual(1)
    expect(HEALTH_CONSENT_VERSION.length).toBeLessThanOrEqual(50)
  })

  it('lists every metric except weight as bound to the health_data consent', () => {
    expect([...CONSENT_BOUND_METRICS].sort()).toEqual(['body_fat_pct', 'max_hr', 'resting_hr'])
  })
})
