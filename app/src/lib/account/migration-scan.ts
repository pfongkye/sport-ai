// Pure scan of the migration SQL for the tables that hold an athlete's rows. Used by the tests
// only (migrations-cascade.test.ts, table-lists.test.ts). Runtime code must not import it: the
// Cloud Run image may not contain the migration files, so USER_TABLES and TABLE_SPECS stay
// constants and the tests keep them in step with the migrations.

const CASCADE = /REFERENCES\s+auth\.users\s*\(\s*id\s*\)\s+ON\s+DELETE\s+CASCADE/i
const REFERENCES_AUTH_USERS = /REFERENCES\s+auth\.users\s*\(\s*id\s*\)/i
export const USER_COLUMNS = ['user_id', 'owner_id']
const NOT_A_COLUMN = /^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|LIKE|EXCLUDE)\b/i

/**
 * Tables that hold personal data but are deliberately not cascaded from auth.users.
 * Each entry must exist in the migrations and must not have a cascading user_id/owner_id column
 * (a stale entry fails the test).
 */
export const EXCEPTIONS: Record<string, string> = {
  strava_webhook_events:
    'owner_id is the Strava athlete id (bigint), not an auth user; rows are deleted by account deletion step 2',
  allowed_emails:
    'keyed by email, no user id column; the row is deleted by account deletion step 3a',
  feature_access:
    'keyed by email, no user id column; the rows are deleted by account deletion step 3a',
}

export interface Column {
  name: string
  /** References auth.users(id), with any ON DELETE action. */
  referencesAuthUsers: boolean
  cascades: boolean
  file: string
}

/** Removes `-- line` and block comments. Text inside single-quoted strings is kept. */
export function stripComments(sql: string): string {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    if (c === "'") {
      let j = i + 1
      while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) j += sql[j] === "'" ? 2 : 1
      out += sql.slice(i, j + 1)
      i = j + 1
    } else if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2)
      i = end === -1 ? sql.length : end + 2
      out += ' '
    } else {
      out += c
      i++
    }
  }
  return out
}

/** Splits on commas that are outside parentheses and single-quoted strings. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let inString = false
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === "'") inString = !inString
    else if (inString) continue
    else if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((p) => p.trim()).filter(Boolean)
}

/** Index of the parenthesis that closes the one at `open`. */
function matchParen(text: string, open: number): number {
  let depth = 0
  let inString = false
  for (let i = open; i < text.length; i++) {
    const c = text[i]
    if (c === "'") inString = !inString
    else if (inString) continue
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return -1
}

function addColumn(tables: Map<string, Column[]>, table: string, def: string, file: string) {
  const m = def.match(/^"?([a-z_][a-z0-9_]*)"?\s+([\s\S]*)$/i)
  if (!m) return
  const list = tables.get(table) ?? []
  list.push({
    name: m[1].toLowerCase(),
    referencesAuthUsers: REFERENCES_AUTH_USERS.test(m[2]),
    cascades: CASCADE.test(m[2]),
    file,
  })
  tables.set(table, list)
}

/** Columns of every table created or altered (ADD COLUMN) in the given migrations. */
export function parseTables(files: { name: string; sql: string }[]): Map<string, Column[]> {
  const tables = new Map<string, Column[]>()
  for (const { name, sql } of files) {
    const text = stripComments(sql)
    const create =
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi
    for (const m of text.matchAll(create)) {
      const open = m.index! + m[0].length - 1
      const close = matchParen(text, open)
      const table = m[1].toLowerCase()
      if (!tables.has(table)) tables.set(table, [])
      for (const item of splitTopLevel(text.slice(open + 1, close))) {
        if (!NOT_A_COLUMN.test(item)) addColumn(tables, table, item, name)
      }
    }
    const alter =
      /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s+([^;]*);/gi
    for (const m of text.matchAll(alter)) {
      for (const action of splitTopLevel(m[2])) {
        const add = action.match(/^ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([\s\S]*)$/i)
        if (add) addColumn(tables, m[1].toLowerCase(), add[1], name)
      }
    }
  }
  return tables
}

export interface Scan {
  checked: string[]
  gaps: string[]
}

/** Checks user_id/owner_id columns and profiles.id. Tables in `exceptions` are skipped. */
export function scan(tables: Map<string, Column[]>, exceptions: Record<string, string>): Scan {
  const checked: string[] = []
  const gaps: string[] = []
  for (const [table, columns] of [...tables].sort(([a], [b]) => a.localeCompare(b))) {
    const owned = columns.filter(
      (c) => USER_COLUMNS.includes(c.name) || (table === 'profiles' && c.name === 'id')
    )
    if (owned.length === 0) continue
    checked.push(table)
    if (table in exceptions) continue
    for (const c of owned) {
      if (!c.cascades)
        gaps.push(
          `${table}.${c.name} (${c.file}) lacks REFERENCES auth.users(id) ON DELETE CASCADE`
        )
    }
  }
  return { checked, gaps }
}


/**
 * Every column that references auth.users(id), as sorted `table.column`, whatever its ON DELETE
 * action and its name. This is the set USER_TABLES (delete-account.ts) must equal.
 */
export function userTableColumns(tables: Map<string, Column[]>): string[] {
  const out: string[] = []
  for (const [table, columns] of tables)
    for (const c of columns) if (c.referencesAuthUsers) out.push(`${table}.${c.name}`)
  return out.sort()
}
