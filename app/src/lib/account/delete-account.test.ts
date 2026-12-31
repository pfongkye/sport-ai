import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fakeAdmin, newState, type FakeState } from './__fixtures__'
import { deleteAccount, USER_TABLES, type DeleteAccountDeps } from './delete-account'
import type { DeauthorizeResult } from '@/lib/integrations/strava/deauthorize'

const U = 'user-1'
const EMAIL = 'Canary.Athlete@Example.COM '
const NORMALISED = 'canary.athlete@example.com'
const ATHLETE = '987654321'
const FILE = 'canary-file-name.fit'
const NOW = new Date('2027-01-15T10:00:00.000Z')

let s: FakeState
let deauthorize: ReturnType<typeof vi.fn>
let spies: ReturnType<typeof vi.spyOn>[]

const deps = (): DeleteAccountDeps => ({
  admin: fakeAdmin(s) as never,
  deauthorize: deauthorize as never,
  now: () => NOW,
})
const run = (email: string | null = EMAIL) => deleteAccount(deps(), { userId: U, email })
const logged = () => JSON.stringify(spies.flatMap((x) => x.mock.calls))
const lines = () =>
  spies.flatMap((x) => x.mock.calls.map((c: unknown[]) => JSON.parse(String(c[0])) as Record<string, unknown>))
const order = () => s.calls.filter((c: string) => !c.startsWith('db.count') && !c.startsWith('db.select:strava'))
const stepNames = (r: { steps: { name: string }[] }) => r.steps.map((x) => x.name)

beforeEach(() => {
  s = newState()
  s.users.add(U)
  s.users.add('user-2')
  s.db = {
    strava_connections: [{ user_id: U, athlete_id: ATHLETE }],
    strava_webhook_events: [
      { id: 1, owner_id: ATHLETE },
      { id: 2, owner_id: '555' },
    ],
    allowed_emails: [{ email: NORMALISED }, { email: 'other@example.com' }],
    feature_access: [
      { email: NORMALISED, feature: 'routes' },
      { email: NORMALISED, feature: 'nutrition' },
      { email: 'other@example.com', feature: 'routes' },
    ],
    profiles: [{ id: U }, { id: 'user-2' }],
    activities: [
      { id: 'a1', user_id: U },
      { id: 'a2', user_id: 'user-2' },
    ],
    recipes: [
      { id: 'r1', owner_id: U, image_path: 'r1.png' },
      { id: 'g1', owner_id: null, image_path: 'g1.png' },
    ],
  }
  s.files = {
    activities: [`${U}/activities/${FILE}`, 'user-2/activities/x.fit'],
    nutrition: [`${U}/meal.jpg`],
    audio: [`${U}/rec/voice.webm`],
    'recipe-images': ['r1.png', 'g1.png'],
  }
  deauthorize = vi.fn(async (): Promise<DeauthorizeResult> => ({ status: 'revoked' }))
  spies = [
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
    vi.spyOn(console, 'error').mockImplementation(() => {}),
    vi.spyOn(console, 'info').mockImplementation(() => {}),
    vi.spyOn(console, 'log').mockImplementation(() => {}),
  ]
})
afterEach(() => vi.restoreAllMocks())

describe('USER_TABLES', () => {
  it('lists every table of the migrations that references auth.users(id)', () => {
    const dir = resolve(__dirname, '../../../../supabase/migrations')
    const found: string[] = []
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql'))) {
      const sql = readFileSync(resolve(dir, f), 'utf8').replace(/--[^\n]*/g, '')
      for (const t of sql.matchAll(
        /CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/g
      )) {
        for (const c of t[2].matchAll(/^\s*(\w+)\s+uuid\b[^\n]*REFERENCES auth\.users\(id\)/gm)) {
          found.push(`${t[1]}.${c[1]}`)
        }
      }
    }
    expect(USER_TABLES.map((t) => `${t.table}.${t.column}`).sort()).toEqual(found.sort())
  })
})

describe('deleteAccount: happy path', () => {
  it('runs the steps in the order of the design and deletes everything of this athlete only', async () => {
    const r = await run()
    expect(r.ok).toBe(true)
    expect(stepNames(r)).toEqual([
      'strava',
      'webhook_events',
      'storage',
      'access_lists',
      'auth_user',
      'check',
    ])
    expect(r.steps.map((x) => x.status)).toEqual(['revoked', 'ok', 'ok', 'ok', 'ok', 'ok'])

    expect(deauthorize).toHaveBeenCalledWith(U)
    expect(order()).toEqual([
      'db.delete:strava_webhook_events',
      'storage.list:activities',
      'storage.list:activities', // the activities/ sub-folder
      'storage.remove:activities',
      'storage.list:nutrition',
      'storage.remove:nutrition',
      'storage.list:audio',
      'storage.list:audio', // the rec/ sub-folder
      'storage.remove:audio',
      'db.select:recipes',
      'storage.remove:recipe-images',
      'db.delete:allowed_emails',
      'db.delete:feature_access',
      'auth.deleteUser',
    ])

    expect(s.users.has(U)).toBe(false)
    expect(s.users.has('user-2')).toBe(true)
    expect(s.db.strava_webhook_events).toEqual([{ id: 2, owner_id: '555' }])
    expect(s.files.activities).toEqual(['user-2/activities/x.fit'])
    expect(s.files.nutrition).toEqual([])
    expect(s.files['recipe-images']).toEqual(['g1.png'])
    expect(s.db.allowed_emails).toEqual([{ email: 'other@example.com' }])
    expect(s.db.feature_access).toEqual([{ email: 'other@example.com', feature: 'routes' }])
    expect(s.db.activities).toEqual([{ id: 'a2', user_id: 'user-2' }])
    expect(r.steps[1]).toMatchObject({ count: 1 })
    expect(r.steps[2].counts).toEqual({ activities: 1, nutrition: 1, audio: 1, 'recipe-images': 1 })
    expect(r.steps[3].counts).toEqual({ allowed_emails: 1, feature_access: 2 })
  })

  it('uses a hard delete', async () => {
    // the fake throws when deleteUser is not called with `false`
    expect((await run()).ok).toBe(true)
  })

  it('skips the webhook step when there is no Strava connection', async () => {
    s.db.strava_connections = []
    deauthorize.mockResolvedValue({ status: 'not_connected' })
    const r = await run()
    expect(r.steps.map((x) => x.status).slice(0, 2)).toEqual(['not_connected', 'skipped'])
    expect(s.db.strava_webhook_events).toHaveLength(2)
    expect(r.ok).toBe(true)
  })

  it('skips the access lists when the session has no email', async () => {
    const r = await run(null)
    expect(r.steps[3].status).toBe('skipped')
    expect(s.db.allowed_emails).toHaveLength(2)
    expect(r.ok).toBe(true)
  })
})

describe('deleteAccount: failures', () => {
  it('a Strava failure does not block the deletion and is reported by code', async () => {
    deauthorize.mockResolvedValue({ status: 'failed', code: 'http_401' })
    const r = await run()
    expect(r.ok).toBe(true)
    expect(r.steps[0]).toEqual({ name: 'strava', status: 'failed', code: 'http_401' })
    expect(s.users.has(U)).toBe(false)
  })

  it('failing to read the connection stops before anything is deleted', async () => {
    s.fail.add('db.select:strava_connections')
    const r = await run()
    expect(r).toMatchObject({ ok: false, failedStep: 'strava' })
    expect(deauthorize).not.toHaveBeenCalled()
    expect(s.files.nutrition).toHaveLength(1)
    expect(s.users.has(U)).toBe(true)
  })

  // Each case: the failing operation, the step it stops, what a retry must still find to do.
  const cases: Array<[string, string, string]> = [
    ['db.delete:strava_webhook_events', 'webhook_events', '42501'],
    ['storage.list:nutrition', 'storage', 'list_failed'],
    ['storage.remove:audio', 'storage', 'remove_failed'],
    ['db.select:recipes', 'storage', 'read_recipes_failed'],
    ['storage.remove:recipe-images', 'storage', 'remove_failed'],
    ['db.delete:allowed_emails', 'access_lists', '42501'],
    ['db.delete:feature_access', 'access_lists', '42501'],
    ['auth.deleteUser', 'auth_user', 'unexpected_failure'],
  ]
  it.each(cases)('failure at %s stops at step %s (%s), keeps the account, and a retry finishes', async (op, step, code) => {
    s.failOnce.add(op)
    const first = await run()
    expect(first.ok).toBe(false)
    expect(first.failedStep).toBe(step)
    expect(first.steps.at(-1)).toMatchObject({ name: step, status: 'failed', code })
    // steps after the failed one did not run
    expect(first.steps.map((x) => x.name).indexOf(step as never)).toBe(first.steps.length - 1)
    // the auth user is still there unless the failing step was the last one before it succeeded
    expect(s.users.has(U)).toBe(true)

    const retry = await run()
    expect(retry.ok).toBe(true)
    expect(s.users.has(U)).toBe(false)
    expect(s.files.activities).toEqual(['user-2/activities/x.fit'])
    expect(s.files['recipe-images']).toEqual(['g1.png'])
    expect(s.db.allowed_emails).toEqual([{ email: 'other@example.com' }])
    expect(s.db.strava_webhook_events).toEqual([{ id: 2, owner_id: '555' }])
  })

  it('a retry after the auth user was removed answers already_gone and succeeds', async () => {
    expect((await run()).ok).toBe(true)
    const again = await run()
    expect(again.ok).toBe(true)
    expect(again.steps.find((x) => x.name === 'auth_user')?.status).toBe('already_gone')
    expect(again.steps.find((x) => x.name === 'webhook_events')?.status).toBe('skipped')
  })

  it('an unexpected throw in a dependency becomes a failed step with code unexpected', async () => {
    deauthorize.mockRejectedValue(new Error(`boom ${EMAIL}`))
    const r = await run()
    expect(r.steps[0]).toEqual({ name: 'strava', status: 'failed', code: 'unexpected' })
    expect(r.ok).toBe(true) // Strava never blocks
    expect(logged()).not.toContain('Canary')
  })
})

describe('deleteAccount: post-check', () => {
  it('counts rows left per table, logs table names and counts, and still succeeds', async () => {
    s.cascadeLeaves.add('activities')
    const r = await run()
    expect(r.ok).toBe(true)
    const check = r.steps.at(-1)!
    expect(check).toMatchObject({ name: 'check', status: 'rows_remain', count: 1, counts: { activities: 1 } })
    expect(lines().find((l) => l.event === 'account_delete_rows_remain')).toMatchObject({
      severity: 'ERROR',
      userId: U,
      tables: { activities: 1 },
    })
  })

  it('counts leftover webhook events of the athlete', async () => {
    deauthorize.mockResolvedValue({ status: 'failed', code: 'network' })
    const original = s.db.strava_webhook_events
    // an event arrives after step 2, before the auth user is deleted
    s.db.strava_webhook_events = []
    const admin = fakeAdmin(s)
    const del = admin.auth.admin.deleteUser
    admin.auth.admin.deleteUser = async (id: string, soft?: boolean) => {
      s.db.strava_webhook_events.push({ id: 9, owner_id: ATHLETE })
      return del(id, soft)
    }
    const r = await deleteAccount({ admin: admin as never, deauthorize: deauthorize as never }, { userId: U, email: EMAIL })
    expect(r.steps.at(-1)).toMatchObject({ status: 'rows_remain', counts: { strava_webhook_events: 1 } })
    void original
  })

  it('reports unchecked when a table cannot be counted, and does not fail', async () => {
    s.fail.add('db.count:ai_usage')
    const r = await run()
    expect(r.ok).toBe(true)
    expect(r.steps.at(-1)).toMatchObject({ status: 'unchecked', count: 0 })
  })

  it('checks every table of USER_TABLES', async () => {
    await run()
    const counted = s.calls.filter((c) => c.startsWith('db.count:')).map((c) => c.slice(9))
    expect(counted).toEqual(expect.arrayContaining(USER_TABLES.map((t) => t.table)))
  })
})

describe('deleteAccount: idempotency and logs', () => {
  it('a second run after success changes nothing and does not touch other athletes', async () => {
    await run()
    const snapshot = structuredClone({ db: s.db, files: s.files })
    await run()
    expect({ db: s.db, files: s.files }).toEqual(snapshot)
    expect(s.users.has('user-2')).toBe(true)
  })

  it('writes one audit line with the user id and the UTC time', async () => {
    await run()
    const audit = lines().filter((l) => l.event === 'account_deleted')
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ userId: U, deletedAt: '2027-01-15T10:00:00.000Z' })
  })

  it('does not write the audit line when the user was already gone', async () => {
    await run()
    spies.forEach((x) => x.mockClear())
    await run()
    expect(logged()).not.toContain('account_deleted"')
  })

  it('logs never contain the email, file names, the Strava id or a database message', async () => {
    s.failOnce.add('db.delete:feature_access')
    await run()
    s.cascadeLeaves.add('activities')
    await run()
    const out = logged()
    expect(out).toContain(U)
    expect(lines().some((l) => l.step === 'storage' && l.userId === U)).toBe(true)
    for (const secret of ['canary', 'Canary', NORMALISED, FILE, ATHLETE, 'secret detail', 'example.com'])
      expect(out).not.toContain(secret)
  })
})
