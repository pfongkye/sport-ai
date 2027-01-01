// Minimal stub of the Supabase endpoints the app touches, so Next.js SERVER code
// (server components, proxy.ts) can run without a real Supabase. Playwright's
// page.route() cannot intercept server-side fetches, hence a real HTTP server.
//
//   GET /auth/v1/user      -> fixture user (any bearer token is accepted; `e2e-nofeat-` and
//                             `e2e-routesonly-` tokens get another email, see feature-toggle.spec.ts)
//   POST /auth/v1/logout   -> 204
//   GET /rest/v1/<table>   -> rows from fixtures.TABLES (filters are ignored;
//                             single/maybeSingle -> first row, `limit` honoured)
//   DELETE /rest/v1/planned_sessions -> removes the matching fixture rows (per access token)
//   PATCH /rest/v1/planned_sessions -> remembers the changed columns per row and access token (GET returns them merged)
//   PATCH /rest/v1/user_settings {language} -> remembered per access token (GET returns it back)
//   PATCH /rest/v1/profiles {primary_goal} -> remembered per access token (GET returns it back; null clears it)
//   Tokens starting with `e2e-gps-` get a latlng stream on every activity (activity map);
//   `e2e-gps-short-` makes it 590 s, `e2e-gps-long-` 10620 s (adaptive playback speeds).
//   Tokens starting with `e2e-edit-` see three activities (editActivities) with eq filters applied, and
//                             PATCH /rest/v1/activities is remembered per token and row (activity edit).
//   Tokens starting with `e2e-new-` have no profile row (onboarding not completed).
//   Tokens starting with `e2e-many-` see 45 activities with eq / or(keyset) / order / limit applied.
//   Tokens starting with `e2e-nutrition-` have one long run planned today (all four fueling slots) and no weight
//                             (profiles.weight_kg null: the nutrition page shows g/kg ranges and a prompt to add a weight).
//                             `-ea-` (with `-weight-`) adds the energy availability inputs (`-ea-fit-` adds a FIT ride, `-ea-strava-` four Strava activities, `-ea-low-` the same with 2500 kcal a day, `-history-` with `-ea-strava-` six
//                             older Strava rides 20-70 days ago that look like totals): health_data consent, body fat 15 %,
//                             confirmed food logs of the 7 days before today (2800 kcal) and a 10 km run yesterday.
//                             Other nutrition tokens have no consent, so the energy availability card is absent.
//                             `-weight-` in the token sets profiles.weight_kg to 72. `-ride-` adds a 3 h ride the same day.
//                             `-estimate-` sets no weight, height 175 cm, age 35 and gender male (`-estimate-any-`: gender null).
//   GET /auth/v1/admin/users -> ADMIN_USERS (admin portal athlete list)
//   feature_access / global_ai_keys (admin portal) are kept in memory, shared by every token: GET with eq filters,
//                             POST (upsert by primary key), DELETE with eq filters. rpc encrypt_api_key / decrypt_api_key
//                             are reversible ("enc:" prefix).
//   Tokens starting with `e2e-athlete-` are an athlete with own state (athlete settings, athlete-settings.spec.ts):
//                             /auth/v1/user returns a user id derived from the token, so each project and test has its own rows.
//                             health_consents, athlete_metrics and profiles.gender/calc_constant/weight_kg are kept in memory per
//                             user id (GET with eq / in / is.null filters, order=date.desc, limit). The service-role writes of the
//                             app (token `e2e-service-key`, user id in the body or in the user_id filter) are applied the way
//                             Postgres would: one active consent per kind (409 / 23505) and no non-weight metric without an active
//                             health_data consent (400 / 23514, migration 035 trigger). The profile has a date of birth
//                             (exactly 40 years and one day ago, so Tanaka gives 180.0). `-observed` in the token adds an
//                             activity with max_hr_bpm 192 two months ago. Other athlete tokens have no activities.
//   other /rest/v1 writes  -> 201 with an empty body
//
// Account deletion (account-deletion.spec.ts, own token per test, never shared between tests):
//   Tokens `e2e-acct-<fresh|stale|flaky>-<name>` are a non-admin athlete with their own id and
//                             email (`acct-<hash>@example.com`, answered by GET /auth/v1/user). `fresh` and `flaky`
//                             signed in a minute ago, `stale` 11 minutes ago.
//                             `e2e-acct-admin-<name>` is the fixture admin (ADMIN_EMAILS) with a fresh sign-in.
//   Settings UI (account-delete-settings.spec.ts) opens pages, and the proxy signs out an email missing from
//                             allowed_emails (cached 30 s by the app, so a row added during the test is too late). Tokens
//                             `e2e-acct-<kind>-<project>-ui-<scenario>-<lang>-r<retry>` have their email seeded in allowed_emails
//                             at start-up, for the scenarios in UI_SCENARIOS, en / fr and retries 0 to 2.
//   POST /__e2e/acct-reset {token} -> that athlete is not deleted, has not failed yet, and is back in allowed_emails.
//   GET /rest/v1/<table>?offset=<n>, n > 0 -> [] (the account export reads every table with `.range()` pages).
//   GET + DELETE /auth/v1/admin/users/:id (auth-js deleteUser reads the user first) -> 200 once for such an athlete, then 404 user_not_found. `flaky` answers 500
//                             the first time. A deleted athlete's rows are gone: GET / HEAD /rest/v1/<table>?<col>=eq.<id> -> [].
//   POST /storage/v1/object/list/:bucket, DELETE /storage/v1/object/:bucket -> in-memory objects, one folder level per list
//                             with limit / offset, like Supabase Storage. Test control: POST /__e2e/storage
//                             {bucket, paths} seeds, GET /__e2e/storage?bucket=x lists every path.
//
// Plan state is opt-in and per bearer token: tokens starting with `e2e-plan-` see an active plan
// (planFixtures) and their deletes, links and revealed activities are remembered in memory; every
// other token sees no plan. A test that changes that state (delete, Sync) uses its own token.
// Filters are still ignored for all other tables. For planned_sessions the stub applies
// `col=eq.x`, `col=in.(a,b)` and `col=is.null` so the app's delete guards behave like PostgREST.
import http from 'node:http'
import { createHash } from 'node:crypto'
import { USER, PROFILE, TABLES, editActivities, GPS_STREAMS, GPS_STREAMS_SHORT, GPS_STREAMS_LONG, GPS_STREAMS_STOPS, planFixtures, planActivities, manyActivities, nutritionSessions, RECIPES } from './fixtures.mjs'

const port = Number(process.env.STUB_SUPABASE_PORT || 54321)

const PLAN_TOKEN_PREFIX = 'e2e-plan-'
/** token -> { deleted: Set<sessionId> } */
const planState = new Map()

// Admin portal state (migration 031 tables). Tests use their own emails / providers so parallel projects do not clash.
const ADMIN_TABLES = { feature_access: ['email', 'feature'], global_ai_keys: ['provider'], allowed_emails: ['email'],
  app_settings: ['key'],
  ai_user_limits: ['user_id'],
  ai_usage: ['user_id', 'day'],
}
// Seeded like a configured install: the fixture user has both modules, `routesonly@` only routes (feature-toggle.spec.ts).
const adminRows = {
  feature_access: [
    { email: 'e2e@example.com', feature: 'routes' },
    { email: 'e2e@example.com', feature: 'nutrition' },
    { email: 'routesonly@example.com', feature: 'routes' },
  ],
  global_ai_keys: [],
  // Seeded so the list is on and the portal test can add and remove emails without signing anyone out.
  allowed_emails: [{ email: 'e2e@example.com' }, { email: 'nofeat@example.com' }, { email: 'routesonly@example.com' }],
  app_settings: [],
  ai_user_limits: [],
  ai_usage: [],
}
const ADMIN_USERS = [
  { id: '00000000-0000-4000-8000-000000000001', email: 'e2e@example.com', last_sign_in_at: '2026-05-02T08:00:00Z' },
  { id: '00000000-0000-4000-8000-000000000002', email: 'routesonly@example.com', last_sign_in_at: '2026-05-01T18:30:00Z' },
  { id: '00000000-0000-4000-8000-000000000003', email: 'nofeat@example.com', last_sign_in_at: '2026-04-28T07:15:00Z' },
  ...['mobile-360x800', 'mobile-390x844', 'desktop-1280x800'].map((n, i) => ({
    id: `00000000-0000-4000-8000-00000000001${i}`,
    email: `athlete-${n}@example.com`,
    last_sign_in_at: null,
  })),
  // Athletes with their own AI key (reset in admin-athlete-actions.spec.ts), one per project.
  ...['mobile-360x800', 'mobile-390x844', 'desktop-1280x800'].map((n, i) => ({
    id: `00000000-0000-4000-8000-00000000002${i}`,
    email: `keyed-${n}@example.com`,
    last_sign_in_at: '2026-04-20T09:00:00Z',
  })),
]
const ago = (ms) => new Date(Date.now() - ms).toISOString()
const H = 3600_000
/** Health data for the admin portal (service role reads only). */
const HEALTH_RUNS = () => [
  ...[0, 1, 2].map((i) => ({ user_id: ADMIN_USERS[i].id, status: 'succeeded', attempts: 1, last_error: null, updated_at: ago((i + 1) * H), week_start: '2026-05-04' })),
  { user_id: ADMIN_USERS[3].id, status: 'failed', attempts: 2, last_error: 'OpenAI request failed: 429 rate limit reached', updated_at: ago(2 * H), week_start: '2026-05-04' },
  { user_id: ADMIN_USERS[4].id, status: 'gave_up', attempts: 4, last_error: 'No AI key configured for the provider', updated_at: ago(5 * H), week_start: '2026-05-04' },
]
const HEALTH_EVENTS = () => [
  ...[1, 2, 3, 4, 5].map((i) => ({ id: i, object_type: 'activity', aspect_type: 'create', received_at: ago(i * H), processed_at: ago(i * H - 5000), attempts: 1, last_error: null })),
  { id: 6, object_type: 'activity', aspect_type: 'update', received_at: ago(30 * 60_000), processed_at: null, attempts: 0, last_error: null },
  { id: 7, object_type: 'activity', aspect_type: 'create', received_at: ago(26 * H), processed_at: null, attempts: 3, last_error: 'Strava 401: token expired for athlete 4242' },
]
/** user id -> banned_until (auth admin updateUserById with ban_duration). */
const banned = new Map()
/** ids of athletes whose user_settings still has an own API key (cleared by a PATCH from the service role). */
const keyed = new Set(ADMIN_USERS.filter((u) => u.email.startsWith('keyed-')).map((u) => u.id))
const tokenOf = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
const MANY_TOKEN_PREFIX = 'e2e-many-'
const isPlanToken = (t) => t.startsWith(PLAN_TOKEN_PREFIX)
// `e2e-plan-relink-` adds a planned run and a saved run today. `e2e-plan-relink-` and `e2e-plan-sync-`
// tokens see no generic fixture on today (see planFixtures), so a day Sync gives the same result every weekday.
const planOptions = (t) => ({
  relink: t.startsWith('e2e-plan-relink-'),
  clearToday: t.startsWith('e2e-plan-relink-') || t.startsWith('e2e-plan-sync-'),
})

function applyFilters(rows, params) {
  return rows.filter((row) => {
    for (const [col, expr] of params) {
      if (['select', 'order', 'limit', 'offset'].includes(col)) continue
      if (!(col in row)) continue
      if (expr.startsWith('eq.') && String(row[col]) !== expr.slice(3)) return false
      if (expr.startsWith('in.(') && !expr.slice(4, -1).split(',').includes(String(row[col]))) return false
      if (expr === 'is.null' && row[col] != null) return false
    }
    return true
  })
}

// `e2e-many-` tokens: activities honour eq filters, `or=(started_at.lt.X,and(started_at.eq.X,id.lt.Y))`,
// `order=started_at.desc,id.desc` and `limit`, like PostgREST (keyset pagination).
function manyActivitiesPage(params) {
  let rows = applyFilters(manyActivities(), params)
  const or = params.get('or')
  if (or) {
    const m = /^\(?started_at\.lt\.([^,]+)(?:,and\(started_at\.eq\.[^,]+,id\.lt\.([^)]+)\))?\)?$/.exec(or)
    if (m) rows = rows.filter((r) => r.started_at < m[1] || (m[2] && r.started_at === m[1] && r.id < m[2]))
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  return rows.sort((a, b) => cmp(b.started_at, a.started_at) || cmp(b.id, a.id))
}

// ── Athlete settings state (migration 035). Tokens `e2e-athlete-*` only. ──────────────────────────────
const ATHLETE_TOKEN_PREFIX = 'e2e-athlete-'
const SERVICE_TOKEN = 'e2e-service-key'
/** user id -> { consents, metrics, profile } */
const athleteState = new Map()
const isAthleteToken = (t) => t.startsWith(ATHLETE_TOKEN_PREFIX)
/** Stable uuid-shaped id per token, so parallel projects and tests do not share rows. */
const athleteUserId = (token) => {
  const h = createHash('sha1').update(token).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const athleteOf = (userId) => {
  if (!athleteState.has(userId)) athleteState.set(userId, { consents: [], metrics: [], profile: {}, token: '' })
  return athleteState.get(userId)
}
const dayOffset = (days, years = 0) => {
  const d = new Date()
  d.setUTCFullYear(d.getUTCFullYear() - years)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString()
}
const pgrstNone = { code: 'PGRST116', message: 'no rows', details: null, hint: null }

function athleteProfile(token, userId) {
  const st = athleteOf(userId)
  return {
    ...PROFILE,
    id: userId,
    date_of_birth: dayOffset(1, 40).slice(0, 10),
    weight_kg: null,
    gender: null,
    calc_constant: null,
    ...st.profile,
  }
}

function athleteActivities(token) {
  if (!token.includes('-observed')) return []
  return [{ id: 'a0a0a0a0-0000-4000-8000-000000000192', user_id: USER.id, started_at: dayOffset(60), max_hr_bpm: 192 }]
}

/** Energy availability inputs of `e2e-nutrition-*-ea-*` tokens (see the header). Dates are UTC days. */
function energyAvailabilityRows(table, rows, token = '') {
  const day = (n) => dayOffset(n).slice(0, 10)
  if (table === 'health_consents') {
    return [{ id: 'c0000000-0000-4000-8000-0000000000ea', user_id: USER.id, kind: 'health_data', granted_at: dayOffset(30), withdrawn_at: null }]
  }
  if (table === 'athlete_metrics') {
    return [{ id: 'm0000000-0000-4000-8000-0000000000ea', user_id: USER.id, metric: 'body_fat_pct', value: 15, date: day(2), source: 'manual' }]
  }
  if (table === 'nutrition_logs') {
    return [1, 2, 3, 4, 5, 6, 7].map((n) => ({
      user_id: USER.id,
      status: 'confirmed',
      local_date: day(n),
      macros: { kcal: token.includes('-ea-low-') ? 2500 : 2800, protein_g: 120, carbs_g: 380, fat_g: 90 },
      items: [],
    }))
  }
  if (table === 'activities') {
    const at = (n) => new Date(`${day(n)}T10:00:00Z`).toISOString()
    const row = (id, n, over) => ({ id: `a0a0a0a0-0000-4000-8000-0000000000${id}`, user_id: USER.id, source: 'upload_fit', sport_type: 'run', started_at: at(n), duration_s: 3000, distance_m: null, calories_kcal: null, ...over })
    // A 10 km run: net running cost, never the device value.
    const run = row('e1', 1, { distance_m: 10000, calories_kcal: 650 })
    // `-ea-fit-`: FIT rides are gross and certain, so the value stays a point.
    if (token.includes('-ea-fit-')) return [run, row('e2', 2, { sport_type: 'cycle', duration_s: 5400, distance_m: 40000, calories_kcal: 1100 })]
    // `-ea-strava-` and `-ea-low-`: Strava calories are uncertain. 72 kg, 15% fat: 1 h at 27 km/h gives a
    // gross band 1814-3370 kcal for 3 h. Classes: total, total, unclear, active only.
    if (token.includes('-ea-strava-') || token.includes('-ea-low-')) {
      const s = (id, n, over) => row(id, n, { source: 'strava', ...over })
      const older = token.includes('-history-')
        ? [20, 30, 40, 50, 60, 70].map((n, i) => s(`f${i}`, n, { sport_type: 'cycle', duration_s: 10800, distance_m: 81000, calories_kcal: 3200 }))
        : []
      return [
        ...older,
        s('e3', 1, { sport_type: 'cycle', duration_s: 10800, distance_m: 81000, calories_kcal: 3200 }),
        s('e4', 2, { sport_type: 'gym', duration_s: 3600, calories_kcal: 300 }),
        s('e5', 3, { sport_type: 'cycle', duration_s: 5400, distance_m: 40000, calories_kcal: 1270 }),
        s('e6', 4, { sport_type: 'gym', duration_s: 3600, calories_kcal: 150 }),
      ]
    }
    return [run]
  }
  return rows
}

/** Row filters PostgREST-style: eq, in, is.null (see applyFilters) plus order=<col>.desc and limit. */
function pick(rows, url, single) {
  let out = applyFilters(rows, url.searchParams)
  const order = url.searchParams.get('order')
  if (order) {
    const [col, dir] = order.split('.')
    out = [...out].sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (dir === 'desc' ? -1 : 1))
  }
  const limit = Number(url.searchParams.get('limit'))
  if (limit > 0) out = out.slice(0, limit)
  return single ? out[0] : out
}

/** Handles athlete tables for `e2e-athlete-*` users and for the service role. Returns false when not its table. */
function handleAthlete(req, res, url, table, token) {
  const service = token === SERVICE_TOKEN
  if (!['health_consents', 'athlete_metrics'].includes(table)) return false
  if (!service && !isAthleteToken(token)) return false
  const wantsObject = (req.headers.accept || '').includes('vnd.pgrst.object')
  const wantsRows = (req.headers.prefer || '').includes('return=representation')
  const userIdFilter = (url.searchParams.get('user_id') ?? '').replace(/^eq\./, '')
  const respond = (rows, status = 200) => {
    if (wantsObject) return rows.length ? send(res, status, rows[0]) : send(res, 406, pgrstNone)
    return send(res, status, rows)
  }
  if (req.method === 'GET') {
    const userId = service ? userIdFilter : athleteUserId(token)
    const st = athleteOf(userId)
    respond(pick(table === 'health_consents' ? st.consents : st.metrics, url, false))
    return true
  }
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    let body = {}
    try {
      body = JSON.parse(raw || '{}')
    } catch {
      // ignore malformed bodies, like any other stubbed write
    }
    if (!service) return send(res, 403, { code: '42501', message: 'permission denied' })
    const userId = body.user_id ?? userIdFilter
    const st = athleteOf(userId)
    const activeHealth = () => st.consents.some((c) => c.kind === 'health_data' && c.withdrawn_at === null)
    if (table === 'health_consents' && req.method === 'POST') {
      if (st.consents.some((c) => c.kind === body.kind && c.withdrawn_at === null)) {
        return send(res, 409, { code: '23505', message: 'duplicate key value violates unique constraint' })
      }
      const row = { id: `c0000000-0000-4000-8000-${String(st.consents.length + 1).padStart(12, '0')}`, granted_at: new Date().toISOString(), withdrawn_at: null, ...body }
      st.consents.push(row)
      return respond([row], 201)
    }
    if (table === 'health_consents' && req.method === 'PATCH') {
      const hit = applyFilters(st.consents, url.searchParams)
      hit.forEach((r) => Object.assign(r, body))
      return wantsRows ? respond(hit) : send(res, 204)
    }
    if (table === 'athlete_metrics' && req.method === 'POST') {
      if (body.metric !== 'weight_kg' && !activeHealth()) {
        return send(res, 400, { code: '23514', message: 'health_data consent required' })
      }
      const now = new Date().toISOString()
      const i = st.metrics.findIndex((r) => r.date === body.date && r.metric === body.metric)
      const row = { created_at: now, ...(i >= 0 ? st.metrics[i] : {}), ...body, updated_at: now }
      if (i >= 0) st.metrics[i] = row
      else st.metrics.push(row)
      return respond([row], 201)
    }
    if (table === 'athlete_metrics' && req.method === 'DELETE') {
      const hit = new Set(applyFilters(st.metrics, url.searchParams))
      st.metrics = st.metrics.filter((r) => !hit.has(r))
      return wantsRows ? respond([...hit]) : send(res, 204)
    }
    send(res, 201)
  })
  return true
}

// Account deletion state (see the header). id -> token, ids deleted so far, flaky tokens already failed once.
const ACCT_TOKEN = /^e2e-acct-(fresh|stale|flaky|admin)-/
const acctUsers = new Map()
const deletedUsers = new Set()
const flakyFailed = new Set()
const storageObjects = new Map()
const bucketPaths = (bucket) => {
  if (!storageObjects.has(bucket)) storageObjects.set(bucket, new Set())
  return storageObjects.get(bucket)
}
const hash12 = (t) => {
  let h = 0xcbf29ce484222325n
  for (const ch of t) h = ((h ^ BigInt(ch.charCodeAt(0))) * 0x100000001b3n) & 0xffffffffffffffffn
  return h.toString(16).padStart(16, '0').slice(0, 12)
}
// Pages of `e2e-acct-*-ui-*` athletes: the allow-list is on (three fixture emails), so these emails are seeded
// before the first request. Order of the token parts: see the header ("Settings UI").
const UI_SCENARIOS = ['default', 'word', 'dialog', 'success', 'stale', 'admin', 'conflict', 'flaky', 'export']
for (const kind of ['fresh', 'stale', 'flaky'])
  for (const project of ['mobile-360x800', 'mobile-390x844', 'desktop-1280x800'])
    for (const scenario of UI_SCENARIOS)
      for (const lang of ['en', 'fr'])
        for (const retry of [0, 1, 2])
          adminRows.allowed_emails.push({
            email: `acct-${hash12(`e2e-acct-${kind}-${project}-ui-${scenario}-${lang}-r${retry}`)}@example.com`,
          })
const acctUser = (token) => {
  const kind = ACCT_TOKEN.exec(token)?.[1]
  if (!kind) return null
  // `admin`: the fixture user (in ADMIN_EMAILS) with a fresh sign-in; never deletable.
  if (kind === 'admin') return { ...USER, last_sign_in_at: new Date(Date.now() - 60_000).toISOString() }
  const h = hash12(token)
  const id = `00000000-0000-4000-8000-${h}`
  acctUsers.set(id, token)
  const minutes = kind === 'stale' ? 11 : 1
  return {
    ...USER,
    id,
    email: `acct-${h}@example.com`,
    last_sign_in_at: new Date(Date.now() - minutes * 60_000).toISOString(),
  }
}
const readJson = (req, cb) => {
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    let body = {}
    try {
      body = JSON.parse(raw || '{}')
    } catch {
      // ignore malformed bodies, like any other stubbed write
    }
    cb(body)
  })
}

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(body === undefined ? '' : JSON.stringify(body))
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`)
    const p = url.pathname
    if (p === '/__health') return send(res, 200, { ok: true })
    if (p === '/auth/v1/user') {
      // Feature-toggle e2e: the token picks the email (module access comes from the seeded feature_access rows).
      const token = (req.headers.authorization ?? '').replace(/^Bearer /i, '')
      const acct = acctUser(token)
      if (acct) return send(res, 200, acct)
      if (token.startsWith('e2e-nofeat-')) return send(res, 200, { ...USER, email: 'nofeat@example.com' })
      if (token.startsWith('e2e-routesonly-')) return send(res, 200, { ...USER, email: 'routesonly@example.com' })
      if (isAthleteToken(token)) return send(res, 200, { ...USER, id: athleteUserId(token) })
      return send(res, 200, USER)
    }
    if (p === '/auth/v1/logout') return send(res, 204)
    if (p === '/auth/v1/admin/users' && req.method === 'GET') {
      return send(res, 200, { aud: 'authenticated', users: ADMIN_USERS.map((u) => ({ ...u, banned_until: banned.get(u.id) ?? null, aud: 'authenticated', created_at: '2026-01-01T00:00:00Z' })) })
    }
    // auth-js `deleteUser` first reads the user (GET), then deletes it (DELETE).
    const acctGet = req.method === 'GET' && p.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/)
    if (acctGet && acctUsers.has(acctGet[1])) {
      const id = acctGet[1]
      if (deletedUsers.has(id)) return send(res, 404, { code: 404, error_code: 'user_not_found', msg: 'User not found' })
      return send(res, 200, { ...USER, id, aud: 'authenticated' })
    }
    const acctDelete = req.method === 'DELETE' && p.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/)
    if (acctDelete && acctUsers.has(acctDelete[1])) {
      const id = acctDelete[1]
      if (deletedUsers.has(id)) return send(res, 404, { code: 404, error_code: 'user_not_found', msg: 'User not found' })
      const token = acctUsers.get(id)
      if (token.startsWith('e2e-acct-flaky-') && !flakyFailed.has(id)) {
        flakyFailed.add(id)
        return send(res, 500, { code: 500, error_code: 'unexpected_failure', msg: 'Database error deleting user' })
      }
      deletedUsers.add(id)
      return send(res, 200, {})
    }
    const storageList = req.method === 'POST' && p.match(/^\/storage\/v1\/object\/list\/([\w-]+)$/)
    if (storageList) {
      return readJson(req, ({ prefix = '', limit = 100, offset = 0 }) => {
        const names = new Map() // name -> is a folder
        for (const path of bucketPaths(storageList[1])) {
          if (!path.startsWith(prefix ? `${prefix}/` : '')) continue
          const rest = path.slice(prefix ? prefix.length + 1 : 0).split('/')
          if (rest.length === 1) names.set(rest[0], false)
          else if (!names.has(rest[0])) names.set(rest[0], true)
        }
        const all = [...names].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, folder]) => ({ name, id: folder ? null : `id-${name}`, metadata: folder ? null : { size: 1 } }))
        send(res, 200, all.slice(offset, offset + limit))
      })
    }
    const storageRemove = req.method === 'DELETE' && p.match(/^\/storage\/v1\/object\/([\w-]+)$/)
    if (storageRemove) {
      return readJson(req, ({ prefixes = [] }) => {
        const set = bucketPaths(storageRemove[1])
        const removed = prefixes.filter((x) => set.delete(x))
        send(res, 200, removed.map((name) => ({ name })))
      })
    }
    if (p === '/__e2e/acct-reset' && req.method === 'POST') {
      // Test control: forget that this `e2e-acct-*` athlete failed once or was deleted, and put the email back in
      // allowed_emails, so a spec can run twice against a stub that is still up (reuseExistingServer).
      return readJson(req, ({ token = '' }) => {
        const h = hash12(token)
        const id = `00000000-0000-4000-8000-${h}`
        deletedUsers.delete(id)
        flakyFailed.delete(id)
        const email = `acct-${h}@example.com`
        if (!adminRows.allowed_emails.some((r) => r.email === email)) adminRows.allowed_emails.push({ email })
        send(res, 200, { ok: true })
      })
    }
    if (p === '/__e2e/storage') {
      if (req.method === 'POST') {
        return readJson(req, ({ bucket, paths = [] }) => {
          paths.forEach((x) => bucketPaths(bucket).add(x))
          send(res, 200, { ok: true })
        })
      }
      return send(res, 200, [...bucketPaths(url.searchParams.get('bucket') ?? '')])
    }
    const adminUser = p.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/)
    if (adminUser) {
      const u = ADMIN_USERS.find((x) => x.id === adminUser[1])
      if (!u) return send(res, 404, { code: 404, error_code: 'user_not_found', msg: 'User not found' })
      if (req.method === 'GET') return send(res, 200, { ...u, banned_until: banned.get(u.id) ?? null, aud: 'authenticated' })
      if (req.method === 'PUT') {
        let raw = ''
        req.on('data', (c) => (raw += c))
        req.on('end', () => {
          const { ban_duration } = JSON.parse(raw || '{}')
          if (ban_duration === 'none') banned.delete(u.id)
          else if (ban_duration) banned.set(u.id, '2126-01-01T00:00:00Z')
          send(res, 200, { ...u, banned_until: banned.get(u.id) ?? null, aud: 'authenticated' })
        })
        return
      }
    }
    if (p === '/rest/v1/rpc/claim_ai_call') return send(res, 200, true)
    if (p === '/rest/v1/rpc/encrypt_api_key' || p === '/rest/v1/rpc/decrypt_api_key') {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        const b = JSON.parse(raw || '{}')
        send(res, 200, p.endsWith('encrypt_api_key') ? `enc:${b.key_text}` : String(b.key_enc ?? '').replace(/^enc:/, ''))
      })
      return
    }
    if (p.startsWith('/rest/v1/') && req.method === 'GET' && Number(url.searchParams.get('offset')) > 0) {
      // Pages after the first (`.range()` of the account export) are empty: the fixtures are never longer than one page.
      return send(res, 200, [])
    }
    if (p.startsWith('/rest/v1/') && (req.method === 'GET' || req.method === 'HEAD')) {
      // The cascade of a deleted athlete: no table has a row for their id any more.
      for (const [, v] of url.searchParams) {
        if (v.startsWith('eq.') && deletedUsers.has(v.slice(3))) return send(res, 200, [], { 'content-range': '*/0' })
      }
    }
    if (p.startsWith('/rest/v1/') && p.slice('/rest/v1/'.length) in ADMIN_TABLES) {
      const table = p.slice('/rest/v1/'.length)
      const pk = ADMIN_TABLES[table]
      const rows = adminRows[table]
      if (req.method === 'GET') {
        const hit = applyFilters(rows, url.searchParams)
        if ((req.headers.accept || '').includes('vnd.pgrst.object')) {
          return hit.length ? send(res, 200, hit[0]) : send(res, 406, { code: 'PGRST116', message: 'no rows', details: null, hint: null })
        }
        return send(res, 200, hit)
      }
      if (req.method === 'DELETE') {
        const hit = new Set(applyFilters(rows, url.searchParams))
        adminRows[table] = rows.filter((r) => !hit.has(r))
        return send(res, 204)
      }
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        for (const row of [].concat(JSON.parse(raw || '[]'))) {
          const i = rows.findIndex((r) => pk.every((k) => r[k] === row[k]))
          if (i >= 0) rows[i] = { ...rows[i], ...row }
          else rows.push(row)
        }
        send(res, 201)
      })
      return
    }
    if (p === '/__e2e/reveal-activities' && req.method === 'POST') {
      // Test control: make the token's hidden activities visible (simulates a Strava import).
      const token = url.searchParams.get('token') ?? ''
      const st = planState.get(token) ?? { deleted: new Set() }
      st.revealed = true
      planState.set(token, st)
      return send(res, 200, { ok: true })
    }
    if (p.startsWith('/rest/v1/')) {
      const table = p.slice('/rest/v1/'.length)
      const token = tokenOf(req)
      const plan = isPlanToken(token) ? planFixtures(new Date(), planOptions(token)) : null
      const state = planState.get(token) ?? { deleted: new Set() }
      planState.set(token, state)
      const liveSessions = () =>
        (plan?.planned_sessions ?? []).filter((r) => !state.deleted.has(r.id)).map((r) => ({ ...r, ...(state.patches?.get(r.id) ?? {}) }))
      if (handleAthlete(req, res, url, table, token)) return
      if (req.method === 'DELETE' && table === 'planned_sessions') {
        const hit = applyFilters(liveSessions(), url.searchParams)
        hit.forEach((r) => state.deleted.add(r.id))
        const single = (req.headers.accept || '').includes('vnd.pgrst.object')
        if (single && !hit.length) {
          return send(res, 406, { code: 'PGRST116', message: 'no rows', details: null, hint: null })
        }
        return send(res, 200, single ? hit[0] : hit)
      }
      if (req.method === 'PATCH' && table === 'planned_sessions' && plan) {
        let raw = ''
        req.on('data', (c) => (raw += c))
        req.on('end', () => {
          let body = {}
          try {
            body = JSON.parse(raw || '{}')
          } catch {
            // ignore malformed bodies, like any other stubbed write
          }
          const hit = applyFilters(liveSessions(), url.searchParams)
          state.patches ??= new Map()
          hit.forEach((r) => state.patches.set(r.id, { ...(state.patches.get(r.id) ?? {}), ...body }))
          const merged = hit.map((r) => ({ ...r, ...body }))
          const single = (req.headers.accept || '').includes('vnd.pgrst.object')
          if (single && !merged.length) return send(res, 406, { code: 'PGRST116', message: 'no rows', details: null, hint: null })
          if (!(req.headers.prefer || '').includes('return=representation')) return send(res, 204)
          send(res, 200, single ? merged[0] : merged)
        })
        return
      }
      if (req.method === 'PATCH' && table === 'activities' && token.startsWith('e2e-edit-')) {
        let raw = ''
        req.on('data', (c) => (raw += c))
        req.on('end', () => {
          let body = {}
          try {
            body = JSON.parse(raw || '{}')
          } catch {
            // ignore malformed bodies, like any other stubbed write
          }
          const hit = applyFilters(editActivities(), url.searchParams)
          state.patches ??= new Map()
          hit.forEach((r) => state.patches.set(r.id, { ...(state.patches.get(r.id) ?? {}), ...body }))
          const merged = hit.map((r) => ({ ...r, ...(state.patches.get(r.id) ?? {}) }))
          const single = (req.headers.accept || '').includes('vnd.pgrst.object')
          if (single && !merged.length) return send(res, 406, { code: 'PGRST116', message: 'no rows', details: null, hint: null })
          if (!(req.headers.prefer || '').includes('return=representation')) return send(res, 204)
          send(res, 200, single ? merged[0] : merged)
        })
        return
      }
      if (req.method === 'GET' && token === 'e2e-service-key' && table === 'weekly_agent_runs') return send(res, 200, HEALTH_RUNS())
      if (req.method === 'GET' && token === 'e2e-service-key' && table === 'strava_webhook_events') return send(res, 200, HEALTH_EVENTS())
      if (req.method === 'PATCH' && table === 'user_settings' && token === 'e2e-service-key') {
        // Admin reset of an athlete's AI settings: forget the own key of the filtered user.
        const id = (url.searchParams.get('user_id') ?? '').replace(/^eq\./, '')
        keyed.delete(id)
        return send(res, 200, [{ user_id: id }])
      }
      if (req.method === 'GET' && table === 'user_settings' && token === 'e2e-service-key') {
        return send(res, 200, [...keyed].map((id) => ({ user_id: id, ai_provider: 'openai', ai_api_key_enc: 'enc:x' })))
      }
      if (req.method === 'PATCH' && table === 'user_settings') {
        let raw = ''
        req.on('data', (c) => (raw += c))
        req.on('end', () => {
          try {
            const { language } = JSON.parse(raw || '{}')
            if (typeof language === 'string') state.language = language
          } catch {
            // ignore malformed bodies, like any other stubbed write
          }
          if ((req.headers.prefer || '').includes('return=representation')) {
            return send(res, 200, [{ user_id: USER.id }])
          }
          send(res, 204)
        })
        return
      }
      if (req.method === 'PATCH' && table === 'profiles') {
        let raw = ''
        req.on('data', (c) => (raw += c))
        req.on('end', () => {
          try {
            const body = JSON.parse(raw || '{}')
            if ('primary_goal' in body) state.goal = body.primary_goal
            if (isAthleteToken(token)) {
              // Owner update of gender, calc_constant and the weight sync (migration 035 CHECK: a constant needs other / unspecified / no gender).
              const st = athleteOf(athleteUserId(token))
              const next = { ...st.profile, ...body }
              if (next.calc_constant && next.gender && !['other', 'unspecified'].includes(next.gender)) {
                return send(res, 400, { code: '23514', message: 'profiles_calc_constant_check' })
              }
              st.profile = next
            }
          } catch {
            // ignore malformed bodies, like any other stubbed write
          }
          if ((req.headers.prefer || '').includes('return=representation')) {
            return send(res, 200, [{ id: USER.id }])
          }
          send(res, 204)
        })
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 201)
      let rows = TABLES[table] ?? []
      if (table === 'user_settings' && state.language) {
        rows = [{ user_id: USER.id, language: state.language, timezone: 'UTC' }]
      }
      // Tokens starting with `e2e-new-` are a user who has not completed onboarding yet (no profile row).
      if (table === 'profiles' && 'goal' in state) rows = rows.map((r) => ({ ...r, primary_goal: state.goal }))
      if (table === 'profiles' && token.startsWith('e2e-new-')) rows = []
      if (table === 'profiles' && token.startsWith('e2e-nutrition-') && token.includes('-weight-')) rows = rows.map((r) => ({ ...r, weight_kg: 72 }))
      // `-estimate-`: no weight, 175 cm, 35 years old, male (`-estimate-any-`: gender not set), for the population weight estimate.
      if (table === 'profiles' && token.startsWith('e2e-nutrition-') && token.includes('-estimate-')) {
        rows = rows.map((r) => ({ ...r, weight_kg: null, height_cm: 175, date_of_birth: dayOffset(10, 35).slice(0, 10), gender: token.includes('-estimate-any-') ? null : 'male' }))
      }
      if (table === 'profiles' && isAthleteToken(token)) rows = [athleteProfile(token, athleteUserId(token))]
      // Plan athletes are 40, so the plan page can compute a Tanaka max HR for the bpm ranges.
      if (table === 'profiles' && plan) rows = rows.map((r) => ({ ...r, date_of_birth: dayOffset(1, 40).slice(0, 10) }))
      if (table === 'activities' && isAthleteToken(token)) rows = athleteActivities(token)
      if (plan && table === 'training_plans') rows = plan.training_plans
      if (token.startsWith('e2e-edit-') && table === 'activities') {
        rows = applyFilters(editActivities(), url.searchParams).map((r) => ({ ...r, ...(state.patches?.get(r.id) ?? {}) }))
      }
      if (plan && table === 'activities') rows = planActivities(new Date(), planOptions(token)).filter((a) => !a.hidden || state.revealed)
      if (plan && table === 'activities') {
        // started_at=gte.X / lte.Y like PostgREST, so the day relink after a Sync sees only that day's activities.
        for (const e of url.searchParams.getAll('started_at')) {
          if (e.startsWith('gte.')) rows = rows.filter((a) => a.started_at >= e.slice(4))
          if (e.startsWith('lte.')) rows = rows.filter((a) => a.started_at <= e.slice(4))
        }
      }
      if (token.startsWith(MANY_TOKEN_PREFIX) && table === 'activities') rows = manyActivitiesPage(url.searchParams)
      if (token.startsWith('e2e-gps-') && table === 'activity_streams') rows = token.startsWith('e2e-gps-short-') ? GPS_STREAMS_SHORT : token.startsWith('e2e-gps-long-') ? GPS_STREAMS_LONG : token.startsWith('e2e-gps-stops-') ? GPS_STREAMS_STOPS : GPS_STREAMS
      if (plan && table === 'planned_sessions') rows = applyFilters(liveSessions(), url.searchParams)
      // `-pending-` tokens have no French text for the main-meal recipe yet (see fixtures.mjs).
      if (table === 'recipe_translations' && token.includes('-pending-')) rows = rows.filter((r) => r.recipe_id !== RECIPES[3].id)
      if (token.startsWith('e2e-nutrition-') && table === 'planned_sessions') rows = applyFilters(nutritionSessions(new Date(), token.includes('-ride-')), url.searchParams)
      if (token.startsWith('e2e-nutrition-') && token.includes('-ea-')) {
        rows = energyAvailabilityRows(table, rows, token)
        // Activities: source=eq and started_at=gte/lt like PostgREST, so the 7-day window and the 90-day history differ.
        if (table === 'activities') {
          const src = url.searchParams.get('source')
          if (src?.startsWith('eq.')) rows = rows.filter((a) => a.source === src.slice(3))
          for (const e of url.searchParams.getAll('started_at')) {
            if (e.startsWith('gte.')) rows = rows.filter((a) => a.started_at >= e.slice(4))
            if (e.startsWith('lt.')) rows = rows.filter((a) => a.started_at < e.slice(3))
          }
        }
      }
      const limit = Number(url.searchParams.get('limit'))
      if (limit > 0) rows = rows.slice(0, limit)
      if ((req.headers.accept || '').includes('vnd.pgrst.object')) {
        return rows.length
          ? send(res, 200, rows[0])
          : send(res, 406, { code: 'PGRST116', message: 'no rows', details: null, hint: null })
      }
      return send(res, 200, rows, { 'content-range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` })
    }
    send(res, 404, { message: `stub: unhandled ${req.method} ${p}` })
  })
  .listen(port, () => console.log(`[stub-supabase] listening on :${port}`))
