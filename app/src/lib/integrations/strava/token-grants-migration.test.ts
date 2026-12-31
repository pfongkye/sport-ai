import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(__dirname, '../../../../..')
const read = (p: string) => readFileSync(resolve(root, p), 'utf8')

const sql = read('supabase/migrations/036_strava_token_grants.sql')
const probes = read('deploy/gcp/lib/check_baselined.sql')
const TOKEN_COLUMNS = ['access_token_enc', 'refresh_token_enc']

/** Code lines of the migration (comments removed). */
const code = sql
  .split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n')

function grantedColumns(): string[] {
  const m = code.match(/GRANT SELECT \(([^)]*)\)\s+ON public\.strava_connections TO authenticated;/)
  if (!m) throw new Error('column GRANT SELECT not found')
  return m[1].split(',').map((c) => c.trim()).filter(Boolean)
}

/** Select strings of the cookie-client reads of strava_connections. Server-only reads are not listed. */
const COOKIE_CLIENT_READS: { file: string; marker: RegExp }[] = [
  { file: 'app/src/lib/integrations/strava/tokens.ts', marker: /export async function getConnection[\s\S]*?\.select\(\s*'([^']+)'/ },
  { file: 'app/src/app/(app)/settings/page.tsx', marker: /\.from\('strava_connections'\)\s*\.select\('([^']+)'/ },
]

describe('036_strava_token_grants.sql', () => {
  it('revokes the table-level privileges of anon and authenticated', () => {
    expect(code).toMatch(/REVOKE ALL ON public\.strava_connections FROM anon, authenticated;/)
  })

  it('grants no token column and no INSERT or UPDATE to authenticated', () => {
    const cols = grantedColumns()
    for (const t of TOKEN_COLUMNS) expect(cols).not.toContain(t)
    expect(cols).not.toContain('expires_at')
    expect(code).not.toMatch(/GRANT (INSERT|UPDATE|ALL)/)
    expect(code).not.toMatch(/GRANT [^;]*TO[^;]*\banon\b/)
    for (const t of TOKEN_COLUMNS) expect(code).not.toContain(t)
  })

  it('keeps DELETE for the disconnect route, which deletes with the cookie client', () => {
    expect(code).toContain('GRANT DELETE ON public.strava_connections TO authenticated;')
    expect(read('app/src/app/api/integrations/strava/disconnect/route.ts')).toContain(
      'deleteConnection(supabase, user.id)'
    )
  })

  it.each(COOKIE_CLIENT_READS)('grants every column selected in $file', ({ file, marker }) => {
    const m = read(file).match(marker)
    expect(m, `select string not found in ${file}`).not.toBeNull()
    const selected = m![1].split(',').map((c) => c.trim())
    expect(selected.length).toBeGreaterThan(0)
    const granted = grantedColumns()
    for (const c of selected) expect(granted, `${file} selects ${c}`).toContain(c)
  })

  it('grants every column of the account export list for strava_connections', () => {
    const src = read('app/src/lib/account/full-export.ts')
    const block = src.match(/name: 'strava_connections',[\s\S]*?columns: \[([\s\S]*?)\]/)
    expect(block).not.toBeNull()
    const cols = [...block![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    expect(cols).toContain('athlete_id')
    for (const c of cols) expect(grantedColumns()).toContain(c)
    for (const t of TOKEN_COLUMNS) expect(cols).not.toContain(t)
  })

  it('does not select a token column anywhere with a cookie client', () => {
    // tokens.ts selects them only in getValidAccessToken, which takes the service-role client.
    const src = read('app/src/lib/integrations/strava/tokens.ts')
    const fn = src.match(/export async function getValidAccessToken\(\s*admin:/)
    expect(fn).not.toBeNull()
    expect(src.match(/select\(\s*'[^']*(access|refresh)_token_enc/g)).toHaveLength(1)
  })

  it('reloads the PostgREST schema cache', () => {
    expect(code).toContain("NOTIFY pgrst, 'reload schema';")
  })

  it('has a probe in check_baselined.sql', () => {
    const i = probes.indexOf("'036_strava_token_grants.sql'")
    expect(i).toBeGreaterThan(-1)
    const probe = probes.slice(i)
    for (const t of TOKEN_COLUMNS)
      expect(probe).toContain(
        `NOT has_column_privilege('authenticated', 'public.strava_connections', '${t}', 'SELECT')`
      )
  })
})
