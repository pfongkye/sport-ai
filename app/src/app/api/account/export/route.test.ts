import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeClient, type Db, type Row } from '@/lib/privacy/__fixtures__'
import {
  buildAccountExport,
  SECRET_COLUMNS,
  SIGNED_URL_TTL_S,
  TABLE_SPECS,
} from '@/lib/account/full-export'

const ME = 'user-1'
const OTHER = 'user-2'
const EMAIL = 'canary.person@example.com'

let db: Db = {}
let authUser: { id: string; email?: string } | null = null
let failing: string[] = []
let objects: Record<string, { path: string; size?: number }[]> = {}
let signCalls: { bucket: string; ttl: number }[] = []

/** Storage stand-in: `list` returns direct children (folders have id null), `createSignedUrls` signs. */
function storage() {
  return {
    from: (bucket: string) => ({
      list: async (prefix: string, opts: { limit: number; offset: number }) => {
        const entries = new Map<
          string,
          { name: string; id: string | null; metadata: { size?: number } | null }
        >()
        for (const o of objects[bucket] ?? []) {
          if (!o.path.startsWith(`${prefix}/`)) continue
          const rest = o.path.slice(prefix.length + 1)
          const [head, ...tail] = rest.split('/')
          if (tail.length) entries.set(head, { name: head, id: null, metadata: null })
          else entries.set(head, { name: head, id: `id-${o.path}`, metadata: { size: o.size } })
        }
        const all = [...entries.values()]
        return {
          data: all.slice(opts.offset, opts.offset + Math.min(opts.limit, 100)),
          error: null,
        }
      },
      createSignedUrls: async (paths: string[], ttl: number) => {
        signCalls.push({ bucket, ttl })
        return {
          data: paths.map((path) => ({
            path,
            signedUrl: `https://storage.example/${bucket}/${path}?token=SIGN_TOKEN`,
            error: null,
          })),
          error: null,
        }
      },
    }),
  }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => fakeClient(db, authUser, failing),
  createAdminClient: async () => ({ ...fakeClient(db, null, failing), storage: storage() }),
}))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }),
  }
})

import { GET } from './route'

const SECRETS = [
  'KEY_CANARY',
  'ACCESS_TOKEN_CANARY',
  'REFRESH_TOKEN_CANARY',
  'EMBEDDING_CANARY',
  'LAST_ERROR_CANARY',
  'EXPIRES_CANARY',
]

function rowFor(table: string, owner: string): Row {
  const spec = TABLE_SPECS.find((s) => s.name === table)!
  const mine = owner === ME
  const row: Row = {}
  for (const c of spec.columns) row[c] = mine ? `${table}.${c}` : `OTHER-${table}.${c}`
  row[spec.filterColumn] = owner
  if (table === 'recipe_translations') row.recipe_id = mine ? 'recipes.id' : 'OTHER-recipes.id'
  if (table === 'recipes') row.image_path = mine ? 'recipes.id.png' : 'OTHER-recipes.png'
  if (table === 'activities')
    row.file_url = mine ? `${ME}/activities/1-run.fit` : `${OTHER}/activities/2-run.fit`
  return row
}

function baseDb(): Db {
  const d: Db = {}
  for (const s of TABLE_SPECS) d[s.name] = [rowFor(s.name, ME), rowFor(s.name, OTHER)]
  d.user_settings[0].ai_api_key_enc = 'KEY_CANARY'
  d.strava_connections[0].access_token_enc = 'ACCESS_TOKEN_CANARY'
  d.strava_connections[0].refresh_token_enc = 'REFRESH_TOKEN_CANARY'
  d.strava_connections[0].expires_at = 'EXPIRES_CANARY'
  d.coaching_messages[0].embedding = 'EMBEDDING_CANARY'
  d.activity_notes[0].embedding = 'EMBEDDING_CANARY'
  d.weekly_agent_runs[0].last_error = 'LAST_ERROR_CANARY'
  return d
}

let spies: ReturnType<typeof vi.spyOn>[] = []
const logged = () => JSON.stringify(spies.flatMap((s) => s.mock.calls))

beforeEach(() => {
  authUser = { id: ME, email: EMAIL }
  failing = []
  signCalls = []
  db = baseDb()
  objects = {
    activities: [
      { path: `${ME}/activities/1-run.fit`, size: 1234 },
      { path: `${ME}/activities/sub/dir/2-ride.gpx`, size: 99 },
      { path: `${OTHER}/activities/2-run.fit`, size: 5 },
    ],
    nutrition: [{ path: `${ME}/meal.jpg`, size: 10 }],
    audio: [{ path: `${ME}/voice.webm`, size: 20 }],
    'recipe-images': [],
  }
  spies = [
    vi.spyOn(console, 'info'),
    vi.spyOn(console, 'error'),
    vi.spyOn(console, 'warn'),
    vi.spyOn(console, 'log'),
  ]
  spies.forEach((s) => s.mockImplementation(() => {}))
})
afterEach(() => vi.restoreAllMocks())

const call = async () => {
  const res = await GET()
  return { res, text: await res.clone().text() }
}

describe('GET /api/account/export', () => {
  it('answers 401 when signed out and reads nothing', async () => {
    authUser = null
    const { res } = await call()
    expect(res.status).toBe(401)
    expect(signCalls).toHaveLength(0)
  })

  it('returns the envelope, headers and one section per table', async () => {
    const { res } = await call()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(res.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="sport-ai-account-\d{4}-\d{2}-\d{2}\.json"$/
    )
    const body = await res.json()
    expect(body.schema).toBe('sport-ai.account-export')
    expect(body.version).toBe(1)
    expect(new Date(body.exported_at).toString()).not.toBe('Invalid Date')
    expect(body.user).toEqual({ id: ME, email: EMAIL })
    expect(body.truncated).toEqual({})
    expect(Object.keys(body.tables).sort()).toEqual(
      [
        'activities',
        'activity_notes',
        'activity_streams',
        'ai_usage',
        'ai_user_limits',
        'athlete_metrics',
        'coach_memories',
        'coach_sessions',
        'coaching_messages',
        'daily_checkins',
        'health_consents',
        'nutrition_analyses',
        'nutrition_logs',
        'planned_sessions',
        'profiles',
        'recipe_image_generations',
        'recipe_likes',
        'recipe_suggestions',
        'recipe_translation_jobs',
        'recipe_translations',
        'recipes',
        'strava_connections',
        'suggested_routes',
        'training_plans',
        'user_nutrition_preferences',
        'user_settings',
        'weekly_agent_runs',
      ].sort()
    )
    for (const [name, rows] of Object.entries(body.tables)) {
      expect(rows, name).toHaveLength(1)
    }
  })

  it("exports only the caller's rows, ignoring a user id in the URL", async () => {
    const { text } = await call()
    expect(text).not.toContain('OTHER-')
    expect(text).not.toContain(OTHER)
  })

  it('never exports secrets, embeddings or the key itself', async () => {
    const { text, res } = await call()
    for (const s of SECRETS) expect(text).not.toContain(s)
    const body = await res.json()
    expect(body.tables.user_settings[0].ai_own_key_set).toBe(true)
    expect(body.tables.user_settings[0]).not.toHaveProperty('ai_api_key_enc')
    expect(body.tables.strava_connections[0]).toMatchObject({
      athlete_id: 'strava_connections.athlete_id',
      scope: 'strava_connections.scope',
    })
    expect(body.tables.strava_connections[0]).not.toHaveProperty('access_token_enc')
  })

  it('reports ai_own_key_set false when no key is stored', async () => {
    db.user_settings[0].ai_api_key_enc = null
    const body = await (await call()).res.json()
    expect(body.tables.user_settings[0].ai_own_key_set).toBe(false)
  })

  it('lists stored files with 15 minute signed links, path, size and expiry', async () => {
    db.recipes[0].image_path = 'recipes.id.png'
    const { res } = await call()
    const body = await res.json()
    const exportedAt = new Date(body.exported_at).getTime()
    const byPath = Object.fromEntries(body.files.map((f: { path: string }) => [f.path, f]))
    expect(Object.keys(byPath).sort()).toEqual(
      [
        `${ME}/activities/1-run.fit`,
        `${ME}/activities/sub/dir/2-ride.gpx`,
        `${ME}/meal.jpg`,
        `${ME}/voice.webm`,
        'recipes.id.png',
      ].sort()
    )
    expect(byPath[`${ME}/activities/1-run.fit`]).toMatchObject({ bucket: 'activities', size: 1234 })
    expect(byPath[`${ME}/voice.webm`].bucket).toBe('audio')
    expect(byPath['recipes.id.png']).toMatchObject({ bucket: 'recipe-images', size: null })
    for (const f of body.files) {
      expect(f.signed_url).toContain('token=SIGN_TOKEN')
      expect(new Date(f.expires_at).getTime() - exportedAt).toBe(900_000)
    }
    expect(signCalls.length).toBeGreaterThan(0)
    expect(signCalls.every((c) => c.ttl === SIGNED_URL_TTL_S && SIGNED_URL_TTL_S === 900)).toBe(
      true
    )
  })

  it('adds a file_url that the listing missed, only under the own prefix', async () => {
    objects = { activities: [], nutrition: [], audio: [], 'recipe-images': [] }
    db.recipes[0].image_path = null
    db.activities[0].file_url = `${ME}/activities/lost.fit`
    db.activities.push({
      ...rowFor('activities', ME),
      id: 'a2',
      file_url: `${OTHER}/activities/stolen.fit`,
    })
    const body = await (await call()).res.json()
    expect(body.files.map((f: { path: string }) => f.path)).toEqual([`${ME}/activities/lost.fit`])
    expect(body.files[0].size).toBeNull()
  })

  it('reads past the 1000 row response cap without gaps or duplicates', async () => {
    db.activity_streams = Array.from({ length: 2503 }, (_, i) => ({
      ...rowFor('activity_streams', ME),
      id: `s${String(i).padStart(5, '0')}`,
    }))
    const body = await (await call()).res.json()
    const ids = body.tables.activity_streams.map((r: Row) => r.id)
    expect(ids).toHaveLength(2503)
    expect(new Set(ids).size).toBe(2503)
    expect(ids).toEqual([...ids].sort())
    expect(body.truncated).toEqual({})
  })

  it('answers 500 with the i18n key and logs only the table and error code', async () => {
    failing = ['activities']
    const { res, text } = await call()
    expect(res.status).toBe(500)
    expect(JSON.parse(text)).toEqual({ error: 'api.accountExportFailed' })
    expect(logged()).toContain('"stage":"activities"')
    expect(logged()).toContain('42501')
    expect(logged()).not.toContain('123.45')
    expect(text).not.toContain('123.45')
  })

  it('logs the user id, table names, counts and codes without content', async () => {
    db.profiles[0].display_name = 'DISPLAY_NAME_CANARY'
    db.coaching_messages[0].content = 'MESSAGE_CANARY'
    const { res } = await call()
    expect(res.status).toBe(200)
    const out = logged()
    expect(out).toContain(ME)
    expect(out).toContain('"profiles":1')
    for (const c of [
      'DISPLAY_NAME_CANARY',
      'MESSAGE_CANARY',
      EMAIL,
      'SIGN_TOKEN',
      '1-run.fit',
      ...SECRETS,
    ]) {
      expect(out).not.toContain(c)
    }
  })
})

describe('buildAccountExport limits', () => {
  const me = { id: ME, email: EMAIL }
  const clients = () => ({
    supabase: fakeClient(db, authUser) as never,
    admin: { ...fakeClient(db, null), storage: storage() } as never,
  })

  it('flags a table cut by the size budget and keeps whole rows only', async () => {
    db.activity_streams = Array.from({ length: 50 }, (_, i) => ({
      ...rowFor('activity_streams', ME),
      id: `s${i}`,
    }))
    const r = await buildAccountExport(clients(), me, new Date(), { maxBytes: 8000 })
    if (!r.ok) throw new Error('expected ok')
    const kept = r.data.tables.activity_streams.length
    expect(kept).toBeLessThan(50)
    expect(r.data.truncated.activity_streams).toEqual({ reason: 'size_limit', returned: kept })
    // The tables read before it were not cut.
    expect(r.data.truncated.profiles).toBeUndefined()
  })

  it('flags a table cut by the row cap', async () => {
    db.activity_streams = Array.from({ length: 30 }, (_, i) => ({
      ...rowFor('activity_streams', ME),
      id: `s${i}`,
    }))
    const r = await buildAccountExport(clients(), me, new Date(), { maxRowsPerTable: 10 })
    if (!r.ok) throw new Error('expected ok')
    expect(r.data.tables.activity_streams).toHaveLength(10)
    expect(r.data.truncated.activity_streams).toEqual({ reason: 'row_limit', returned: 10 })
  })

  it('flags the file list when it exceeds the cap', async () => {
    const r = await buildAccountExport(clients(), me, new Date(), { maxFiles: 2 })
    if (!r.ok) throw new Error('expected ok')
    expect(r.data.files).toHaveLength(2)
    expect(r.data.truncated.files).toEqual({ reason: 'file_limit', returned: 2 })
  })
})

describe('table specs', () => {
  it('select explicit columns and never a secret column', () => {
    for (const s of TABLE_SPECS) {
      expect(s.columns.join()).not.toContain('*')
      for (const secret of SECRET_COLUMNS[s.name] ?? [])
        expect(s.columns, s.name).not.toContain(secret)
      expect(s.orderBy.length).toBeGreaterThan(0)
    }
    expect(SECRET_COLUMNS.user_settings).toContain('ai_api_key_enc')
    expect(SECRET_COLUMNS.strava_connections).toEqual(
      expect.arrayContaining(['access_token_enc', 'refresh_token_enc'])
    )
  })

  it('reads the server-only tables with the service role', () => {
    const adminTables = TABLE_SPECS.filter((s) => s.client === 'admin').map((s) => s.name)
    expect(adminTables.sort()).toEqual([
      'ai_usage',
      'ai_user_limits',
      'recipe_translation_jobs',
      'user_settings',
    ])
  })

  it('covers every migration table that holds the athlete rows', () => {
    // Tables with an owner column that the export leaves out, with the reason.
    const skipped: Record<string, string> = {
      strava_webhook_events:
        'owner_id is a Strava athlete id; server-side event queue, no athlete content',
    }
    const dir = join(__dirname, '../../../../../../supabase/migrations')
    const found = new Set<string>()
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql'))) {
      const sql = readFileSync(join(dir, f), 'utf8')
      for (const m of sql.matchAll(
        /CREATE TABLE (?:IF NOT EXISTS )?public\.(\w+) \(([\s\S]*?)\n\);/g
      )) {
        const body = m[2]
        if (
          /^\s*(user_id|owner_id)\s/m.test(body) ||
          /^\s*id\s+uuid\s+PRIMARY KEY REFERENCES auth\.users/m.test(body)
        ) {
          found.add(m[1])
        }
      }
      // recipe_translations has no owner column but belongs to owned recipes.
      if (/CREATE TABLE (?:IF NOT EXISTS )?public\.recipe_translations/.test(sql))
        found.add('recipe_translations')
    }
    const exported = new Set(TABLE_SPECS.map((s) => s.name))
    const missing = [...found].filter((t) => !exported.has(t) && !(t in skipped))
    expect(missing).toEqual([])
    expect(found.size).toBeGreaterThan(20)
  })
})
