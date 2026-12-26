import { describe, it, expect } from 'vitest'
import { activityDraftSchema } from './draft-schema'
import { insertManualActivity } from './insert-manual'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'

const base = { sportType: 'gym', startedAt: '2026-10-20T10:00:00.000Z' }

describe('activity draft title', () => {
  it('is optional and defaults to null, so older clients keep working', () => {
    expect(activityDraftSchema.parse(base).title).toBeNull()
  })

  it('is trimmed and limited to 120 characters', () => {
    expect(activityDraftSchema.parse({ ...base, title: '  Leg day ' }).title).toBe('Leg day')
    expect(activityDraftSchema.safeParse({ ...base, title: 'x'.repeat(121) }).success).toBe(false)
  })

  it('is stored apart from the notes', async () => {
    const fake = makeFakeSupabase({ tables: { activities: [] } })
    const draft = activityDraftSchema.parse({ ...base, title: 'Leg day', notes: 'Felt strong, heavy squats today' })
    await insertManualActivity(fake.client, 'u1', draft)
    expect(fake.tables.activities[0]).toMatchObject({ title: 'Leg day', notes: 'Felt strong, heavy squats today' })
  })

  it('stores null when there is no title', async () => {
    const fake = makeFakeSupabase({ tables: { activities: [] } })
    await insertManualActivity(fake.client, 'u1', activityDraftSchema.parse(base))
    expect(fake.tables.activities[0].title).toBeNull()
  })
})
