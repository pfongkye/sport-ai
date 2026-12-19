import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { claimAnalysis, deleteMealLog } from './meal-log'

const sql = readFileSync(resolve(__dirname, '../../../../supabase/migrations/024_nutrition_logs_items.sql'), 'utf8')

describe('024_nutrition_logs_items.sql', () => {
  it('is re-runnable', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS items jsonb/)
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.nutrition_analyses/)
    expect(sql).toMatch(/ON CONFLICT \(id\) DO UPDATE/)
    for (const m of sql.matchAll(/CREATE POLICY "([^"]+)"/g)) expect(sql).toContain(`DROP POLICY IF EXISTS "${m[1]}"`)
  })
  it('enables RLS on the new table and scopes every policy to the owner', () => {
    expect(sql).toContain('ALTER TABLE public.nutrition_analyses ENABLE ROW LEVEL SECURITY')
    const policies = [...sql.matchAll(/CREATE POLICY[\s\S]*?;/g)].map((m) => m[0])
    expect(policies).toHaveLength(3)
    for (const p of policies) expect(p).toMatch(/auth\.uid\(\)(::text)?\s*=/)
  })
  it('keeps meal-photos private, owner-read only, with no client write policy', () => {
    expect(sql).toMatch(/'meal-photos',\s*'meal-photos',\s*false/)
    expect(sql).not.toMatch(/ON storage\.objects FOR (INSERT|UPDATE|DELETE)/)
    expect(sql).toMatch(/storage\.foldername\(name\)\)\[1\]/)
  })
})

describe('RLS isolation (fake client simulating the policies)', () => {
  const rows = [
    { id: '11111111-1111-4111-8111-111111111111', user_id: 'alice' },
    { id: '22222222-2222-4222-8222-222222222222', user_id: 'bob' },
  ]
  it("a user cannot delete another user's log", async () => {
    const fake = makeFakeSupabase({ rlsUserId: 'alice', tables: { nutrition_logs: rows } })
    expect(await deleteMealLog(fake.client as never, 'alice', rows[1].id)).toBe(false)
    expect(fake.tables.nutrition_logs).toHaveLength(2)
    expect(await deleteMealLog(fake.client as never, 'alice', rows[0].id)).toBe(true)
  })
  it("another user's analyses do not count toward my cap", async () => {
    const now = new Date('2025-06-02T10:00:00Z')
    const fake = makeFakeSupabase({
      rlsUserId: 'alice',
      tables: { nutrition_analyses: [{ user_id: 'bob', created_at: now.toISOString() }, { user_id: 'bob', created_at: now.toISOString() }] },
    })
    expect(await claimAnalysis(fake.client as never, 'alice', now, 1)).toBe(true)
    expect(await claimAnalysis(fake.client as never, 'alice', now, 1)).toBe(false)
  })
})
