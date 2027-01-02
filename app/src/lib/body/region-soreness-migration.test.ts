import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { REGION_IDS } from './regions'

const root = resolve(__dirname, '../../../..')
const file = '037_region_soreness.sql'
const sql = readFileSync(resolve(root, 'supabase/migrations', file), 'utf8')

describe('037_region_soreness.sql', () => {
  it('has a valid name and is re-runnable', () => {
    expect(file).toMatch(/^[0-9]{3}_[a-z0-9_]+\.sql$/)
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.region_soreness')
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS')
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.region_soreness_require_consent()')
    for (const m of sql.matchAll(/CREATE POLICY "([^"]+)"/g))
      expect(sql).toContain(`DROP POLICY IF EXISTS "${m[1]}"`)
    for (const m of sql.matchAll(/CREATE TRIGGER (\w+)\s+\w+ \w+(?: OR \w+)? ON (public\.\w+)/g))
      expect(sql).toContain(`DROP TRIGGER IF EXISTS ${m[1]} ON ${m[2]}`)
    expect(sql).toContain("NOTIFY pgrst, 'reload schema'")
  })

  it('region CHECK lists the same 36 ids as REGION_IDS in regions.ts', () => {
    const m = sql.match(/region\s+text\s+NOT NULL\s+CHECK \(region IN \(([\s\S]*?)\)\)/)
    expect(m).not.toBeNull()
    const ids = [...m![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1])
    expect(ids).toHaveLength(36)
    expect(new Set(ids).size).toBe(36)
    expect([...ids].sort()).toEqual([...REGION_IDS].sort())
  })

  it('value is a smallint 0 to 10, the bounds of the API', () => {
    expect(sql).toMatch(/value\s+smallint\s+NOT NULL CHECK \(value BETWEEN 0 AND 10\)/)
  })

  it('keeps one rating per athlete, region and local day', () => {
    expect(sql).toMatch(/UNIQUE \(user_id, region, local_date\)/)
    expect(sql).toMatch(/local_date\s+date\s+NOT NULL/)
  })

  it('has no free-text column (Decision 9)', () => {
    expect(sql).not.toMatch(/\b(note|notes|comment|description)\b\s+text/i)
  })

  it('cascades from auth.users (Req 7.7)', () => {
    expect(sql.match(/REFERENCES auth\.users\(id\) ON DELETE CASCADE/g)).toHaveLength(1)
  })

  it('requires an active health_data consent for every insert and update (Req 4.15, 7.1)', () => {
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE ON public\.region_soreness/)
    expect(sql).toMatch(/c\.kind = 'health_data' AND c\.withdrawn_at IS NULL/)
    expect(sql).toMatch(/USING ERRCODE = 'check_violation'/)
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.region_soreness_require_consent() FROM PUBLIC, anon, authenticated'
    )
  })

  it('lets the athlete read and delete own rows only; writes go through the server (Req 7.4, 7.5)', () => {
    expect(sql).toContain('ALTER TABLE public.region_soreness ENABLE ROW LEVEL SECURITY')
    const policies = [...sql.matchAll(/CREATE POLICY[\s\S]*?;/g)].map((m) => m[0])
    expect(policies).toHaveLength(2)
    for (const p of policies) expect(p).toMatch(/USING \(auth\.uid\(\) = user_id\)/)
    expect(policies.filter((p) => /FOR (INSERT|UPDATE|ALL)/.test(p))).toHaveLength(0)
    expect(sql).toContain('REVOKE ALL ON public.region_soreness FROM PUBLIC, anon, authenticated')
    expect(sql).toContain('GRANT SELECT, DELETE ON public.region_soreness TO authenticated')
    expect(sql).toContain('GRANT ALL ON public.region_soreness TO service_role')
    expect(sql).not.toMatch(/GRANT [^;]*(INSERT|UPDATE|ALL)[^;]* TO (anon|authenticated)/)
    expect(sql).not.toMatch(/TO anon/)
  })

  it('is probed by check_baselined.sql', () => {
    const probe = readFileSync(resolve(root, 'deploy/gcp/lib/check_baselined.sql'), 'utf8')
    expect(probe).toContain(`'${file}'`)
  })

  it('is not read by the admin portal (Req 7.4)', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(name)) files.push(p)
      }
    }
    for (const dir of [
      'src/lib/admin',
      'src/components/admin',
      'src/app/api/admin',
      'src/app/(app)/admin',
    ])
      walk(resolve(root, 'app', dir))
    expect(files.length).toBeGreaterThan(0)
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/region_soreness/)
  })
})
