import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fakeClient, type Db } from '@/lib/privacy/__fixtures__'

let db: Db = {}
let authUser: { id: string } | null = null
let failing: string[] = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => fakeClient(db, authUser, failing),
}))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }),
  }
})

import { GET } from './route'

const CANARY_WEIGHT = 71.31
const CANARY_DOB = '1987-06-05'
const CANARY_SORENESS = 7

const logged = () => JSON.stringify([...spies.flatMap((s) => s.mock.calls)])
let spies: ReturnType<typeof vi.spyOn>[] = []

beforeEach(() => {
  authUser = { id: 'u1' }
  failing = []
  db = {
    profiles: [
      {
        id: 'u1',
        display_name: 'Not exported',
        primary_goal: 'Not exported',
        date_of_birth: CANARY_DOB,
        height_cm: 180,
        weight_kg: 70,
        gender: 'other',
        calc_constant: 'female',
      },
      { id: 'u2', date_of_birth: '2000-01-01', height_cm: 150, weight_kg: 50, gender: 'male' },
    ],
    athlete_metrics: [
      {
        user_id: 'u1',
        date: '2026-01-02',
        metric: 'weight_kg',
        value: CANARY_WEIGHT,
        source: 'athlete_entered',
        confirmed_deviation: false,
        created_at: 'c',
        updated_at: 'u',
      },
      {
        user_id: 'u1',
        date: '2026-01-01',
        metric: 'max_hr',
        value: 190,
        source: 'formula',
        confirmed_deviation: true,
        created_at: 'c',
        updated_at: 'u',
      },
      {
        user_id: 'u2',
        date: '2026-01-01',
        metric: 'weight_kg',
        value: 99.99,
        source: 'formula',
        confirmed_deviation: false,
        created_at: 'c',
        updated_at: 'u',
      },
    ],
    region_soreness: [
      {
        id: 'r1',
        user_id: 'u1',
        local_date: '2026-01-02',
        region: 'knee_left',
        value: CANARY_SORENESS,
        created_at: 'c',
        updated_at: 'u',
      },
      {
        id: 'r0',
        user_id: 'u1',
        local_date: '2026-01-01',
        region: 'head',
        value: 0,
        created_at: 'c',
        updated_at: 'u',
      },
      {
        id: 'r2',
        user_id: 'u2',
        local_date: '2026-01-02',
        region: 'knee_left',
        value: 9,
        created_at: 'c',
        updated_at: 'u',
      },
    ],
    health_consents: [
      {
        id: 'c1',
        user_id: 'u1',
        kind: 'health_data',
        version: 'v1',
        granted_at: 'g',
        withdrawn_at: null,
      },
      {
        id: 'c2',
        user_id: 'u2',
        kind: 'ai_share',
        version: 'v1',
        granted_at: 'g',
        withdrawn_at: null,
      },
    ],
  }
  spies = [
    vi.spyOn(console, 'info').mockImplementation(() => {}),
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
    vi.spyOn(console, 'error').mockImplementation(() => {}),
    vi.spyOn(console, 'log').mockImplementation(() => {}),
  ]
})
afterEach(() => vi.restoreAllMocks())

describe('GET /api/privacy/export', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await GET()).status).toBe(401)
  })

  it('returns exactly the four sections with only the caller rows', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(
      [
        'athlete_metrics',
        'exported_at',
        'health_consents',
        'profile',
        'region_soreness',
        'schema',
        'version',
      ].sort()
    )
    expect(body.schema).toBe('sport-ai.health-export')
    expect(body.version).toBe(1)
    expect(body.exported_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(body.profile).toEqual({
      date_of_birth: CANARY_DOB,
      height_cm: 180,
      weight_kg: 70,
      gender: 'other',
      calc_constant: 'female',
    })
    expect(body.athlete_metrics).toHaveLength(2)
    expect(body.athlete_metrics.map((r: { value: number }) => r.value).sort()).toEqual([
      190,
      CANARY_WEIGHT,
    ])
    expect(body.region_soreness).toEqual([
      { local_date: '2026-01-01', region: 'head', value: 0, created_at: 'c', updated_at: 'u' },
      {
        local_date: '2026-01-02',
        region: 'knee_left',
        value: CANARY_SORENESS,
        created_at: 'c',
        updated_at: 'u',
      },
    ])
    expect(body.health_consents).toEqual([
      { id: 'c1', kind: 'health_data', version: 'v1', granted_at: 'g', withdrawn_at: null },
    ])
    expect(JSON.stringify(body)).not.toContain('u2')
  })

  it('sets attachment, dated filename and no-store', async () => {
    const res = await GET()
    const today = new Date().toISOString().slice(0, 10)
    expect(res.headers.get('Content-Disposition')).toBe(
      `attachment; filename="sport-ai-health-data-${today}.json"`
    )
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(res.headers.get('Content-Type')).toContain('application/json')
  })

  it('returns a null profile and empty lists for a new athlete', async () => {
    authUser = { id: 'u3' }
    const body = await (await GET()).json()
    expect(body.profile).toBeNull()
    expect(body.athlete_metrics).toEqual([])
    expect(body.region_soreness).toEqual([])
    expect(body.health_consents).toEqual([])
  })

  it('500 when the soreness read fails', async () => {
    failing = ['region_soreness']
    const res = await GET()
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.privacyExportFailed')
  })

  it('500 with an i18n key when a read fails, and logs no database message', async () => {
    failing = ['athlete_metrics']
    const res = await GET()
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.privacyExportFailed')
    expect(logged()).toContain('42501')
    expect(logged()).not.toContain('secret')
    expect(logged()).not.toContain('1990-01-01')
  })

  it('logs ids and counts only, never values or dates of birth', async () => {
    await GET()
    const out = logged()
    expect(out).toContain('u1')
    expect(out).not.toContain(String(CANARY_WEIGHT))
    expect(out).not.toContain(CANARY_DOB)
    expect(out).not.toContain('1987')
  })
})
