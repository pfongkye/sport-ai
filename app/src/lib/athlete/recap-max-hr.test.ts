import { describe, it, expect, vi, afterEach } from 'vitest'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { loadRecapMaxHr } from './recap-max-hr'

type FakeDb = Record<string, Record<string, unknown>[]>
const load = (tables: FakeDb, failOn: string[] = []) =>
  loadRecapMaxHr(makeFakeSupabase({ tables, failOn }).client as never, 'u1')

const metric = (over: Record<string, unknown>) => ({
  user_id: 'u1',
  date: '2026-01-01',
  metric: 'max_hr',
  value: 187,
  source: 'athlete_entered',
  ...over,
})
const consent = (over: Record<string, unknown>) => ({
  user_id: 'u1',
  kind: 'ai_share',
  withdrawn_at: null,
  ...over,
})

afterEach(() => vi.restoreAllMocks())

describe('loadRecapMaxHr', () => {
  it('returns nothing for an athlete with no rows', async () => {
    expect(await load({ athlete_metrics: [], health_consents: [] })).toEqual({
      stored: null,
      aiShare: false,
    })
  })

  it('returns the latest max_hr row with its source, as a number', async () => {
    const db = {
      athlete_metrics: [
        metric({ date: '2026-01-01', value: '180.00', source: 'athlete_entered' }),
        metric({ date: '2026-06-01', value: '186.00', source: 'medical_test' }),
        metric({ date: '2026-09-01', metric: 'resting_hr', value: 50 }),
      ],
      health_consents: [],
    }
    expect((await load(db)).stored).toEqual({ bpm: 186, source: 'medical_test' })
  })

  it('reads an active ai_share consent only', async () => {
    expect((await load({ athlete_metrics: [], health_consents: [consent({})] })).aiShare).toBe(true)
    expect(
      (await load({ athlete_metrics: [], health_consents: [consent({ kind: 'health_data' })] }))
        .aiShare
    ).toBe(false)
    expect(
      (
        await load({
          athlete_metrics: [],
          health_consents: [consent({ withdrawn_at: '2026-02-01T00:00:00Z' })],
        })
      ).aiShare
    ).toBe(false)
  })

  it("never reads another athlete's rows", async () => {
    const db = {
      athlete_metrics: [metric({ user_id: 'u2', value: 150 })],
      health_consents: [consent({ user_id: 'u2' })],
    }
    expect(await load(db)).toEqual({ stored: null, aiShare: false })
  })

  it('fails safe on a read error: no value, no consent, only the user id and a code in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const db = { athlete_metrics: [metric({})], health_consents: [consent({})] }
    expect(await load(db, ['athlete_metrics.select'])).toEqual({
      stored: null,
      aiShare: true,
    })
    expect(await load(db, ['health_consents.select'])).toEqual({
      stored: { bpm: 187, source: 'athlete_entered' },
      aiShare: false,
    })
    const logged = JSON.stringify(warn.mock.calls)
    expect(logged).toContain('u1')
    expect(logged).not.toContain('187')
    expect(logged).not.toContain('select failed')
  })
})
