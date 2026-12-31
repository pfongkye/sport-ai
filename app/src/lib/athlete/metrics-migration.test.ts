import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { METRIC_BOUNDS } from './validate'

const root = resolve(__dirname, '../../../..')
const file = '035_athlete_metrics.sql'
const sql = readFileSync(resolve(root, 'supabase/migrations', file), 'utf8')

describe('035_athlete_metrics.sql', () => {
  it('has a valid name and is re-runnable', () => {
    expect(file).toMatch(/^[0-9]{3}_[a-z0-9_]+\.sql$/)
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.athlete_metrics')
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.health_consents')
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS gender text/)
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS calc_constant text/)
    for (const m of sql.matchAll(/CREATE POLICY "([^"]+)"/g))
      expect(sql).toContain(`DROP POLICY IF EXISTS "${m[1]}"`)
    for (const m of sql.matchAll(/ADD CONSTRAINT (\w+)/g))
      expect(sql).toContain(`DROP CONSTRAINT IF EXISTS ${m[1]}`)
    for (const m of sql.matchAll(/CREATE TRIGGER (\w+)\s+\w+ \w+(?: OR \w+)? ON (public\.\w+)/g))
      expect(sql).toContain(`DROP TRIGGER IF EXISTS ${m[1]} ON ${m[2]}`)
  })

  it('stores gender with the four values of the spec (Req 1.1)', () => {
    expect(sql).toContain("gender IN ('female', 'male', 'other', 'unspecified')")
    expect(sql).toMatch(/calc_constant IN \('female', 'male'\) AND \(gender IS NULL OR gender IN \('other', 'unspecified'\)\)/)
  })

  it('uses the same hard bounds as validate.ts (Req 2.6)', () => {
    for (const metric of ['weight_kg', 'resting_hr', 'max_hr', 'body_fat_pct'] as const) {
      const { min, max } = METRIC_BOUNDS[metric]
      expect(sql).toMatch(new RegExp(`metric = '${metric}'\\s+AND value BETWEEN ${min}\\s+AND ${max}\\)`))
    }
  })

  it('lists the metrics and sources of the spec, one value per athlete, day and metric', () => {
    expect(sql).toContain("metric IN ('weight_kg', 'resting_hr', 'max_hr', 'body_fat_pct')")
    expect(sql).toContain("source IN ('formula', 'activity_observed', 'athlete_entered', 'medical_test')")
    expect(sql).toContain('PRIMARY KEY (user_id, date, metric)')
    expect(sql).toMatch(/confirmed_deviation boolean\s+NOT NULL DEFAULT false/)
  })

  it('cascades from auth.users on both new tables (Req 7.7)', () => {
    expect(sql.match(/REFERENCES auth\.users\(id\) ON DELETE CASCADE/g)).toHaveLength(2)
  })

  it('requires an active health_data consent for metrics other than weight (Req 7.1)', () => {
    expect(sql).toMatch(/NEW\.metric <> 'weight_kg' AND NOT EXISTS/)
    expect(sql).toMatch(/c\.kind = 'health_data' AND c\.withdrawn_at IS NULL/)
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE ON public\.athlete_metrics/)
    expect(sql).toContain('WHERE withdrawn_at IS NULL')
  })

  it('lets the athlete read and delete own rows only; writes go through the server (Req 7.4, 7.5)', () => {
    expect(sql).toContain('ALTER TABLE public.athlete_metrics ENABLE ROW LEVEL SECURITY')
    expect(sql).toContain('ALTER TABLE public.health_consents ENABLE ROW LEVEL SECURITY')
    const policies = [...sql.matchAll(/CREATE POLICY[\s\S]*?;/g)].map((m) => m[0])
    expect(policies).toHaveLength(3)
    for (const p of policies) expect(p).toMatch(/USING \(auth\.uid\(\) = user_id\)/)
    expect(policies.filter((p) => /FOR (INSERT|UPDATE|ALL)/.test(p))).toHaveLength(0)

    expect(sql).toContain('REVOKE ALL ON public.athlete_metrics FROM PUBLIC, anon, authenticated')
    expect(sql).toContain('REVOKE ALL ON public.health_consents FROM PUBLIC, anon, authenticated')
    expect(sql).toContain('GRANT SELECT, DELETE ON public.athlete_metrics TO authenticated')
    expect(sql).toContain('GRANT SELECT ON public.health_consents TO authenticated')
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
    for (const dir of ['src/lib/admin', 'src/components/admin', 'src/app/api/admin', 'src/app/(app)/admin'])
      walk(resolve(root, 'app', dir))
    expect(files.length).toBeGreaterThan(0)
    for (const f of files) {
      const text = readFileSync(f, 'utf8')
      expect(text, f).not.toMatch(/athlete_metrics|health_consents/)
    }
  })
})
