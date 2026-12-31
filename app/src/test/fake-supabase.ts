/**
 * In-memory stand-in for the Supabase query chain, for unit tests. It applies `select(cols)`
 * (AGENTS.md #129: a fake that returns whole rows hides a route that leaks columns), `eq`, `is`,
 * `gte`, `lte`, `lt`, `order` and `limit`, and never returns rows of a filter it does not apply.
 */
export type Row = Record<string, unknown>
export type FakeDb = Record<string, Row[]>

export function fakeSupabase(
  db: FakeDb,
  opts: {
    user?: { id: string } | null
    failTable?: { table: string; code: string } | null
    /** Called with every table queried, so a test can assert what was (not) read. */
    onRead?: (table: string) => void
  } = {}
) {
  return {
    auth: { getUser: async () => ({ data: { user: opts.user ?? null } }) },
    from: (table: string) => {
      opts.onRead?.(table)
      const filters: ((r: Row) => boolean)[] = []
      let cols: string[] | null = null
      let limit = Infinity
      let order: { col: string; asc: boolean } | null = null
      const run = () => {
        if (opts.failTable?.table === table) {
          return { data: null, error: { code: opts.failTable.code, message: 'secret row 187.37' } }
        }
        let out = (db[table] ?? []).filter((r) => filters.every((f) => f(r)))
        if (order) {
          const { col, asc } = order
          out = [...out].sort((a, b) =>
            asc
              ? String(a[col]).localeCompare(String(b[col]))
              : String(b[col]).localeCompare(String(a[col]))
          )
        }
        out = out.slice(0, limit)
        if (cols) {
          const keep = cols
          out = out.map((r) => Object.fromEntries(keep.map((c) => [c, r[c]])))
        }
        return { data: out, error: null }
      }
      const q: Record<string, unknown> = {
        select: (c: string) => ((cols = c.split(',').map((s) => s.trim())), q),
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
        gte: (c: string, v: string) => (filters.push((r) => (r[c] as string) >= v), q),
        lte: (c: string, v: string) => (filters.push((r) => (r[c] as string) <= v), q),
        lt: (c: string, v: string) => (filters.push((r) => (r[c] as string) < v), q),
        order: (col: string, o: { ascending: boolean }) => ((order = { col, asc: o.ascending }), q),
        limit: (n: number) => ((limit = n), q),
        maybeSingle: async () => {
          const r = run()
          return { data: r.data?.[0] ?? null, error: r.error }
        },
        then: (res: (v: unknown) => unknown) => res(run()),
      }
      return q
    },
  }
}
