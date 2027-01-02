import { describe, it, expect } from 'vitest'
import {
  AI_CONTEXT_KEYS,
  AI_METRIC_KEYS,
  AI_SORENESS_KEYS,
  SORENESS_WINDOW_DAYS,
  ageBand,
  buildAiHealthContext,
  hasAiShareConsent,
  renderAiHealthContext,
  type AiContextInput,
} from './ai-context'

const USER_ID = '8f14e45f-ceea-4d2a-9c1b-0a1b2c3d4e5f'
const EMAIL = 'athlete.canary@example.com'
const NOTES = 'CANARY-NOTES-torn-meniscus-left-knee'
const DOB = '1984-03-09'

const ai = { kind: 'ai_share' as const, withdrawn_at: null }
const stored = { kind: 'health_data' as const, withdrawn_at: null }

// Extra fields a caller might pass by mistake (a full Profile row, metric rows, consent rows).
const profile = {
  id: USER_ID,
  display_name: 'Canary Name',
  email: EMAIL,
  notes: NOTES,
  date_of_birth: DOB,
  height_cm: 178.4,
  weight_kg: 72.6,
  gender: 'female' as const,
  created_at: '2026-01-02T03:04:05.678Z',
}

const metrics = [
  {
    date: '2026-01-10',
    metric: 'resting_hr' as const,
    value: 51.4,
    source: 'athlete_entered' as const,
  },
  {
    date: '2026-02-20',
    metric: 'resting_hr' as const,
    value: 49.6,
    source: 'medical_test' as const,
  },
  {
    date: '2026-02-01',
    metric: 'max_hr' as const,
    value: 186.2,
    source: 'activity_observed' as const,
  },
  { date: '2026-02-01', metric: 'body_fat_pct' as const, value: 18.5, source: 'formula' as const },
  {
    date: '2026-02-01',
    metric: 'weight_kg' as const,
    value: 71.9,
    source: 'athlete_entered' as const,
  },
].map((m) => ({
  ...m,
  user_id: USER_ID,
  notes: NOTES,
  created_at: '2026-02-01T10:00:00.000Z',
  updated_at: '2026-02-01T10:00:00.000Z',
}))

// Extra fields a caller might pass by mistake (a full region_soreness row).
const sorenessRows = [
  { local_date: '2026-02-27', region: 'thigh_front_left', value: 4 },
  { local_date: '2026-02-28', region: 'thigh_front_left', value: 6 },
  { local_date: '2026-03-01', region: 'knee_right', value: 0 },
].map((r) => ({
  ...r,
  id: 'b1a2c3d4-0000-4000-8000-000000000001',
  user_id: USER_ID,
  note: NOTES,
  created_at: '2026-02-28T10:00:00.000Z',
  updated_at: '2026-02-28T10:00:00.000Z',
}))

const consentRow = { ...ai, id: 'c1', user_id: USER_ID, granted_at: '2026-01-01T00:00:00.000Z' }

const full = (over: Partial<AiContextInput> = {}): AiContextInput => ({
  profile,
  metrics,
  soreness: sorenessRows,
  consents: [consentRow],
  asOf: '2026-03-01',
  ...over,
})

describe('consent gate (Req 7.2)', () => {
  it('shares nothing without any consent', () => {
    expect(buildAiHealthContext(full({ consents: [] }))).toEqual({ shared: false })
  })
  it('shares nothing when ai_share is withdrawn', () => {
    const c = [{ kind: 'ai_share' as const, withdrawn_at: '2026-02-01T00:00:00.000Z' }]
    expect(buildAiHealthContext(full({ consents: c }))).toEqual({ shared: false })
  })
  it('shares nothing with only a health_data consent', () => {
    expect(buildAiHealthContext(full({ consents: [stored] }))).toEqual({ shared: false })
  })
  it('shares nothing when the only ai_share consent is withdrawn, even next to health_data', () => {
    const c = [stored, { kind: 'ai_share' as const, withdrawn_at: '2026-02-01T00:00:00.000Z' }]
    const ctx = buildAiHealthContext(full({ consents: c }))
    expect(ctx).toEqual({ shared: false })
    expect(renderAiHealthContext(ctx)).toBe('')
    expect(JSON.stringify(ctx)).not.toMatch(/\d/)
  })
  it('shares when a new ai_share consent follows a withdrawn one', () => {
    const c = [{ kind: 'ai_share' as const, withdrawn_at: '2026-02-01T00:00:00.000Z' }, ai]
    expect(hasAiShareConsent(c)).toBe(true)
    expect(buildAiHealthContext(full({ consents: c })).shared).toBe(true)
  })
})

describe('allow-list (Req 7.3)', () => {
  const ctx = buildAiHealthContext(full())
  const json = JSON.stringify(ctx)
  const text = renderAiHealthContext(ctx)

  it('outputs exactly the allow-listed keys', () => {
    expect(Object.keys(ctx).sort()).toEqual([...AI_CONTEXT_KEYS].sort())
    if (!ctx.shared) throw new Error('expected shared')
    for (const m of ctx.metrics) expect(Object.keys(m).sort()).toEqual([...AI_METRIC_KEYS].sort())
    for (const r of ctx.soreness ?? [])
      expect(Object.keys(r).sort()).toEqual([...AI_SORENESS_KEYS].sort())
  })

  it('never contains the date of birth, birth year, user id or email', () => {
    for (const out of [json, text]) {
      expect(out).not.toContain(DOB)
      expect(out).not.toContain('1984')
      expect(out).not.toContain('03-09')
      expect(out).not.toContain(USER_ID)
      expect(out).not.toContain('8f14e45f')
      expect(out).not.toContain(EMAIL)
      expect(out).not.toContain('@')
    }
  })

  it('never contains free text or names passed in extra fields', () => {
    for (const out of [json, text]) {
      expect(out).not.toContain('CANARY')
      expect(out).not.toContain(NOTES)
      expect(out).not.toContain('meniscus')
    }
  })

  it('never contains an ISO date or timestamp', () => {
    for (const out of [json, text]) {
      expect(out).not.toMatch(/\d{4}-\d{2}-\d{2}/)
      expect(out).not.toMatch(/\d{2}:\d{2}/)
      expect(out).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
    }
  })

  it('ignores keys that are not on the allow-list even when the input is cast to carry them', () => {
    const sneaky = full({
      profile: {
        ...profile,
        injuries: [{ note: NOTES }],
        extra: NOTES,
      } as AiContextInput['profile'],
    })
    const out = JSON.stringify(buildAiHealthContext(sneaky))
    expect(out).not.toContain(NOTES)
    expect(out).not.toContain('injuries')
    expect(out).not.toContain('extra')
  })

  it('does not output display_name', () => {
    expect(json).not.toContain('Canary Name')
    expect(text).not.toContain('Canary Name')
  })
})

describe('age band', () => {
  it('uses 5-year bands with the boundary on the multiple of 5', () => {
    expect(ageBand(39)).toBe('35–39')
    expect(ageBand(40)).toBe('40–44')
    expect(ageBand(44)).toBe('40–44')
    expect(ageBand(45)).toBe('45–49')
    expect(ageBand(0)).toBe('0–4')
    expect(ageBand(89)).toBe('85–89')
    expect(ageBand(90)).toBe('90+')
    expect(ageBand(104)).toBe('90+')
  })
  it('gives no band for a missing, negative or fractional age', () => {
    expect(ageBand(null)).toBeNull()
    expect(ageBand(-1)).toBeNull()
    expect(ageBand(40.5)).toBeNull()
  })
  it('turns 40 on the birthday, not the day before', () => {
    const p = (dob: string) => full({ profile: { date_of_birth: dob }, asOf: '2026-03-09' })
    expect(buildAiHealthContext(p('1986-03-09'))).toMatchObject({ ageBand: '40–44' })
    expect(buildAiHealthContext(p('1986-03-10'))).toMatchObject({ ageBand: '35–39' })
  })
  it('omits age when the date of birth is missing or invalid, or after asOf', () => {
    for (const dob of [null, undefined, 'not-a-date', '2030-01-01']) {
      const ctx = buildAiHealthContext(full({ profile: { date_of_birth: dob, height_cm: 170 } }))
      expect(ctx).not.toHaveProperty('ageBand')
      expect(renderAiHealthContext(ctx)).not.toContain('Age')
    }
  })
})

describe('rounding, sources and omissions', () => {
  it('rounds height and weight to whole units and metrics to whole numbers', () => {
    const ctx = buildAiHealthContext(full())
    expect(ctx).toMatchObject({ heightCm: 178, weightKg: 73, gender: 'female', ageBand: '40–44' })
  })

  it('keeps the latest value per metric with its source label', () => {
    const ctx = buildAiHealthContext(full())
    if (!ctx.shared) throw new Error('expected shared')
    expect(ctx.metrics).toEqual([
      { metric: 'resting_hr', value: 50, source: 'medical_test' },
      { metric: 'max_hr', value: 186, source: 'activity_observed' },
      { metric: 'body_fat_pct', value: 19, source: 'formula' },
    ])
  })

  it('does not output the weight_kg metric', () => {
    const ctx = buildAiHealthContext(full())
    if (!ctx.shared) throw new Error('expected shared')
    expect(ctx.metrics.map((m) => m.metric)).not.toContain('weight_kg')
  })

  it('renders every source label and the attribution line in text', () => {
    const text = renderAiHealthContext(buildAiHealthContext(full()))
    expect(text).toContain('Age band: 40–44')
    expect(text).toContain('Gender: female')
    expect(text).toContain('Height: 178 cm')
    expect(text).toContain('Weight: 73 kg')
    expect(text).toContain('Resting heart rate: 50 bpm (medical test)')
    expect(text).toContain('Max heart rate: 186 bpm (observed in activities)')
    expect(text).toContain('Body fat: 19 % (formula estimate)')
    expect(text).toContain('Never name a diagnosis')
    const entered = buildAiHealthContext(
      full({
        metrics: [{ date: '2026-02-01', metric: 'max_hr', value: 190, source: 'athlete_entered' }],
      })
    )
    expect(renderAiHealthContext(entered)).toContain(
      'Max heart rate: 190 bpm (entered by the athlete)'
    )
  })

  it('omits missing, zero, negative and non-finite values and invalid sources', () => {
    const ctx = buildAiHealthContext({
      profile: { date_of_birth: null, height_cm: 0, weight_kg: NaN, gender: null },
      metrics: [
        { date: '2026-02-01', metric: 'max_hr', value: -3, source: 'formula' },
        { date: '2026-02-01', metric: 'resting_hr', value: 50, source: 'bogus' as never },
      ],
      consents: [ai],
      asOf: '2026-03-01',
    })
    expect(ctx).toEqual({ shared: true, metrics: [] })
  })

  it('outputs the gender as stored, including unspecified, and drops unknown values', () => {
    const g = (gender: unknown) =>
      buildAiHealthContext(full({ profile: { gender: gender as never } }))
    expect(g('unspecified')).toMatchObject({ gender: 'unspecified' })
    expect(g('other')).toMatchObject({ gender: 'other' })
    expect(g('free text')).not.toHaveProperty('gender')
  })

  it('handles a null profile', () => {
    expect(buildAiHealthContext(full({ profile: null, metrics: [], soreness: [] }))).toEqual({
      shared: true,
      metrics: [],
    })
  })
})

describe('soreness (Req 4.15)', () => {
  const soreness = (rows: { local_date: string; region: string; value: number }[]) =>
    buildAiHealthContext(full({ soreness: rows }))
  const entries = (ctx: ReturnType<typeof buildAiHealthContext>) =>
    ctx.shared ? (ctx.soreness ?? []) : []

  it('shares the latest rating per region as { region, value } only', () => {
    const ctx = buildAiHealthContext(full())
    expect(entries(ctx)).toEqual([
      { region: 'thigh_front_left', value: 6 },
      { region: 'knee_right', value: 0 },
    ])
    expect(renderAiHealthContext(ctx)).toContain(
      '- Soreness rated by the athlete (0-10): thigh_front_left 6, knee_right 0'
    )
  })

  it('shares nothing without ai_share, also with a health_data consent', () => {
    expect(buildAiHealthContext(full({ consents: [stored] }))).toEqual({ shared: false })
    expect(buildAiHealthContext(full({ consents: [] }))).toEqual({ shared: false })
    expect(JSON.stringify(buildAiHealthContext(full({ consents: [stored] })))).not.toContain(
      'thigh_front'
    )
  })

  it('uses a window of 7 days: day 7 is in, day 8 and future dates are out', () => {
    expect(SORENESS_WINDOW_DAYS).toBe(7)
    const ctx = soreness([
      { local_date: '2026-02-22', region: 'head', value: 3 }, // 7 days before asOf
      { local_date: '2026-02-21', region: 'neck', value: 3 }, // 8 days
      { local_date: '2026-03-02', region: 'chest', value: 3 }, // tomorrow
    ])
    expect(entries(ctx)).toEqual([{ region: 'head', value: 3 }])
  })

  it('takes the latest rating even when an older one is higher, then drops it when stale', () => {
    const ctx = soreness([
      { local_date: '2026-02-25', region: 'abdomen', value: 9 },
      { local_date: '2026-02-28', region: 'abdomen', value: 2 },
    ])
    expect(entries(ctx)).toEqual([{ region: 'abdomen', value: 2 }])
  })

  it('drops unknown regions and values that are not whole numbers 0 to 10', () => {
    const ctx = soreness([
      { local_date: '2026-03-01', region: 'thigh_left', value: 3 },
      { local_date: '2026-03-01', region: 'head', value: 11 },
      { local_date: '2026-03-01', region: 'neck', value: -1 },
      { local_date: '2026-03-01', region: 'chest', value: 2.5 },
      { local_date: '2026-03-01', region: 'abdomen', value: 10 },
    ])
    expect(entries(ctx)).toEqual([{ region: 'abdomen', value: 10 }])
  })

  it('leaves the key out when no rating qualifies and never outputs dates, ids or notes', () => {
    const none = soreness([])
    expect(none.shared && 'soreness' in none).toBe(false)
    const out =
      JSON.stringify(buildAiHealthContext(full())) +
      renderAiHealthContext(buildAiHealthContext(full()))
    expect(out).not.toContain(NOTES)
    expect(out).not.toContain('b1a2c3d4')
    expect(out).not.toContain('2026-02-28')
  })
})
