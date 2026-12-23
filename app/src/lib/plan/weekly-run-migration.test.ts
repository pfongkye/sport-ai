import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const dir = resolve(__dirname, '../../../../supabase/migrations')
const file = '029_weekly_agent_runs.sql'
const sql = readFileSync(resolve(dir, file), 'utf8')

describe('029_weekly_agent_runs.sql', () => {
  it('has a valid name and is re-runnable', () => {
    expect(file).toMatch(/^[0-9]{3}_[a-z0-9_]+\.sql$/)
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.weekly_agent_runs/)
    for (const m of sql.matchAll(/CREATE POLICY "([^"]+)"/g))
      expect(sql).toContain(`DROP POLICY IF EXISTS "${m[1]}"`)
  })

  it('is unique per athlete and week with the documented statuses', () => {
    expect(sql).toMatch(/UNIQUE \(user_id, week_start\)/)
    expect(sql).toMatch(/status IN \('pending', 'running', 'succeeded', 'failed', 'gave_up'\)/)
    expect(sql).toMatch(/REFERENCES auth\.users\(id\) ON DELETE CASCADE/)
  })

  it('enables RLS, scopes every policy to the owner and lets the athlete change seen_at only', () => {
    expect(sql).toContain('ALTER TABLE public.weekly_agent_runs ENABLE ROW LEVEL SECURITY')
    const policies = [...sql.matchAll(/CREATE POLICY[\s\S]*?;/g)].map((m) => m[0])
    expect(policies).toHaveLength(2)
    for (const p of policies) expect(p).toMatch(/auth\.uid\(\) = user_id/)
    expect(sql).toContain('REVOKE ALL ON public.weekly_agent_runs FROM anon, authenticated')
    const select = sql.match(/GRANT SELECT \(([^)]*)\)\s+ON public\.weekly_agent_runs TO authenticated/)
    expect(select).not.toBeNull()
    expect(select![1]).toContain('preview')
    expect(select![1]).not.toContain('last_error')
    expect(sql).toContain('GRANT UPDATE (seen_at) ON public.weekly_agent_runs TO authenticated')
    expect(sql).not.toMatch(/GRANT [^;]*(INSERT|DELETE)[^;]* TO authenticated/)
    expect(sql).toContain('GRANT ALL ON public.weekly_agent_runs TO service_role')
  })

  it('is probed by check_baselined.sql', () => {
    const probe = readFileSync(resolve(__dirname, '../../../../deploy/gcp/lib/check_baselined.sql'), 'utf8')
    expect(probe).toContain(`'${file}'`)
  })
})
