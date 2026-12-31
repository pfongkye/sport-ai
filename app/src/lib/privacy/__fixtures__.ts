export type Row = Record<string, unknown>
export type Db = Record<string, Row[]>

const MAX_ROWS = 1000

/**
 * In-memory stand-in for the supabase chain the privacy routes use: select / delete / update with
 * eq filters, column projection, order, maybeSingle, and `.select()` after delete or update returning the touched rows.
 * `fail` makes every query on the named table return a Postgres-style error.
 * Mirrors the 035 grants: a delete on health_consents fails like it would for `authenticated`.
 */
export function fakeClient(db: Db, user: { id: string } | null, fail: string[] = []) {
  return {
    auth: { getUser: async () => ({ data: { user } }) },
    from: (table: string) => {
      const filters: ((r: Row) => boolean)[] = []
      let mode: 'select' | 'delete' | 'update' = 'select'
      let patch: Row = {}
      let single = false
      let cols: string[] | null = null
      const sorts: string[] = []
      let window: [number, number] | null = null
      const run = () => {
        if (fail.includes(table) || (mode === 'delete' && table === 'health_consents')) {
          return { data: null, error: { code: '42501', message: 'secret 123.45 1990-01-01' } }
        }
        let matched = (db[table] ?? []).filter((r) => filters.every((f) => f(r)))
        if (mode === 'select') {
          for (const c of [...sorts].reverse()) {
            matched = [...matched].sort((a, b) =>
              (a[c] as string) < (b[c] as string) ? -1 : (a[c] as string) > (b[c] as string) ? 1 : 0
            )
          }
          // PostgREST caps every response at max_rows (1000), range or not.
          const [from, to] = window ?? [0, MAX_ROWS - 1]
          matched = matched.slice(from, Math.min(to + 1, from + MAX_ROWS))
        }
        if (mode === 'delete') {
          db[table] = (db[table] ?? []).filter((r) => !matched.includes(r))
        } else if (mode === 'update') {
          matched.forEach((r) => Object.assign(r, patch))
        }
        const pick = (r: Row) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : { ...r })
        const out = matched.map(pick)
        return { data: single ? (out[0] ?? null) : out, error: null }
      }
      const q: Record<string, unknown> = {
        select: (c?: string) => (c && (cols = c.split(',').map((x) => x.trim())), q),
        delete: () => ((mode = 'delete'), q),
        update: (p: Row) => ((mode = 'update'), (patch = p), q),
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        order: (c: string) => (sorts.push(c), q),
        range: (a: number, b: number) => ((window = [a, b]), q),
        in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
        not: (c: string, op: string, v: unknown) => (
          op === 'is' && filters.push((r) => (r[c] ?? null) !== v),
          q
        ),
        maybeSingle: () => ((single = true), q),
        then: (res: (v: unknown) => unknown) => res(run()),
      }
      return q
    },
  }
}
