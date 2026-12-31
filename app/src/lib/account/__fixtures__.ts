import { USER_TABLES } from './delete-account'

export type Row = Record<string, unknown>

export interface FakeState {
  db: Record<string, Row[]>
  /** bucket -> object paths */
  files: Record<string, string[]>
  users: Set<string>
  /** Operation names that fail, e.g. 'db.delete:allowed_emails'. `failOnce` entries are removed after one failure. */
  fail: Set<string>
  failOnce: Set<string>
  /** Order of every external call. */
  calls: string[]
  /** Rows the cascade leaves behind, as `table` names, to test the post-check. */
  cascadeLeaves: Set<string>
  /** Entries returned per `list` page (fake server cap). */
  pageCap: number
}

export function newState(): FakeState {
  return {
    db: {},
    files: {},
    users: new Set(),
    fail: new Set(),
    failOnce: new Set(),
    calls: [],
    cascadeLeaves: new Set(),
    pageCap: 100,
  }
}

/**
 * In-memory stand-in for the service-role client: query builder (select, delete, eq, not,
 * maybeSingle, head count), Storage (list one folder level with pages, remove) and
 * `auth.admin.deleteUser` with the cascade of USER_TABLES.
 */
export function fakeAdmin(s: FakeState) {
  const shouldFail = (op: string) => {
    if (s.failOnce.delete(op)) return true
    return s.fail.has(op)
  }
  return {
    from: (table: string) => {
      const filters: Array<(r: Row) => boolean> = []
      let mode: 'select' | 'delete' = 'select'
      let head = false
      let cols: string[] | null = null
      let single = false
      const run = () => {
        const op = `db.${mode === 'delete' ? 'delete' : head ? 'count' : 'select'}:${table}`
        s.calls.push(op)
        if (shouldFail(op)) {
          return { data: null, count: null, error: { code: '42501', message: 'secret detail' } }
        }
        const rows = s.db[table] ?? []
        const matched = rows.filter((r) => filters.every((f) => f(r)))
        if (mode === 'delete') {
          s.db[table] = rows.filter((r) => !matched.includes(r))
          return { data: null, count: matched.length, error: null }
        }
        const out = matched.map((r) =>
          cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : { ...r }
        )
        return { data: head ? null : single ? (out[0] ?? null) : out, count: matched.length, error: null }
      }
      const q: Record<string, unknown> = {
        select: (c?: string, o?: { head?: boolean }) => {
          if (c && c !== '*') cols = c.split(',').map((x) => x.trim())
          head = !!o?.head
          return q
        },
        delete: () => ((mode = 'delete'), q),
        eq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) === String(v)), q),
        not: (c: string, op: string, v: unknown) => {
          if (op === 'is' && v === null) filters.push((r) => r[c] !== null && r[c] !== undefined)
          return q
        },
        maybeSingle: () => ((single = true), q),
        then: (res: (v: unknown) => unknown) => res(run()),
      }
      return q
    },
    storage: {
      from: (bucket: string) => ({
        list: async (
          prefix: string,
          opts: { limit?: number; offset?: number } = {}
        ) => {
          s.calls.push(`storage.list:${bucket}`)
          if (shouldFail(`storage.list:${bucket}`)) return { data: null, error: { message: 'x' } }
          const seen = new Map<string, boolean>() // name -> isFolder
          for (const p of s.files[bucket] ?? []) {
            if (!p.startsWith(`${prefix}/`)) continue
            const rest = p.slice(prefix.length + 1).split('/')
            if (rest.length === 1) seen.set(rest[0], false)
            else if (!seen.has(rest[0])) seen.set(rest[0], true)
          }
          const all = [...seen.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, folder]) => ({ name, id: folder ? null : `id-${name}` }))
          const offset = opts.offset ?? 0
          const limit = Math.min(opts.limit ?? 100, s.pageCap)
          return { data: all.slice(offset, offset + limit), error: null }
        },
        remove: async (paths: string[]) => {
          s.calls.push(`storage.remove:${bucket}`)
          if (shouldFail(`storage.remove:${bucket}`)) return { data: null, error: { message: 'x' } }
          s.files[bucket] = (s.files[bucket] ?? []).filter((p) => !paths.includes(p))
          return { data: paths.map((name) => ({ name })), error: null }
        },
      }),
    },
    auth: {
      admin: {
        deleteUser: async (id: string, soft?: boolean) => {
          s.calls.push('auth.deleteUser')
          if (soft !== false) throw new Error('hard delete expected')
          if (shouldFail('auth.deleteUser')) {
            return { data: null, error: { status: 500, code: 'unexpected_failure', message: 'Database error deleting user' } }
          }
          if (!s.users.has(id)) {
            return { data: null, error: { status: 404, code: 'user_not_found', message: 'User not found' } }
          }
          s.users.delete(id)
          for (const { table, column } of USER_TABLES) {
            if (s.cascadeLeaves.has(table)) continue
            s.db[table] = (s.db[table] ?? []).filter((r) => r[column] !== id)
          }
          return { data: { user: null }, error: null }
        },
      },
    },
  }
}
