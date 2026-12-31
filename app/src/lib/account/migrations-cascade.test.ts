import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

// Account deletion (spec account-deletion, Req 5.1): deleting the auth user must remove every row
// of the athlete through ON DELETE CASCADE. This test fails when a migration adds a user_id or
// owner_id column that does not cascade from auth.users, so a new table cannot silently keep data
// after an account deletion.

const migrationsDir = resolve(__dirname, '../../../../supabase/migrations')

const CASCADE = /REFERENCES\s+auth\.users\s*\(\s*id\s*\)\s+ON\s+DELETE\s+CASCADE/i
const USER_COLUMNS = ['user_id', 'owner_id']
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
  list.push({ name: m[1].toLowerCase(), cascades: CASCADE.test(m[2]), file })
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

function readMigrations() {
  return readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, sql: readFileSync(resolve(migrationsDir, name), 'utf8') }))
}

describe('parser', () => {
  it('flags a user_id column without the cascade, over several lines and with comments', () => {
    const sql = `
      -- user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE  (comment, ignored)
      CREATE TABLE IF NOT EXISTS public.notes (
        id      uuid PRIMARY KEY,
        user_id uuid NOT NULL, -- forgot the foreign key
        body    text
      );
      CREATE TABLE public.tags (
        id uuid PRIMARY KEY,
        owner_id uuid
          REFERENCES auth.users(id)
          ON DELETE SET NULL
      );
      CREATE TABLE public.late (id uuid PRIMARY KEY);
      ALTER TABLE public.late ADD COLUMN IF NOT EXISTS user_id uuid NOT NULL;
    `
    const result = scan(parseTables([{ name: '900_sample.sql', sql }]), {})
    expect(result.checked).toEqual(['late', 'notes', 'tags'])
    expect(result.gaps).toHaveLength(3)
    expect(result.gaps.join('\n')).toMatch(
      /^late\.user_id[\s\S]*\nnotes\.user_id[\s\S]*\ntags\.owner_id/
    )
  })

  it('accepts a cascading column on one line, on several lines, and with a trailing comment', () => {
    const sql = `
      CREATE TABLE public.a (
        user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS public.b (
        id uuid PRIMARY KEY,
        owner_id uuid
          REFERENCES auth.users (id)
          ON DELETE CASCADE, /* the athlete */
        CONSTRAINT b_unique UNIQUE (owner_id, id)
      );
      CREATE TABLE public.c (id uuid PRIMARY KEY, label text);
      ALTER TABLE public.c ADD COLUMN user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE;
    `
    const result = scan(parseTables([{ name: '900_sample.sql', sql }]), {})
    expect(result.checked).toEqual(['a', 'b', 'c'])
    expect(result.gaps).toEqual([])
  })

  it('skips a table listed in the exceptions', () => {
    const sql = 'CREATE TABLE public.events (owner_id bigint NOT NULL);'
    const tables = parseTables([{ name: '900_sample.sql', sql }])
    expect(scan(tables, {}).gaps).toHaveLength(1)
    expect(scan(tables, { events: 'Strava id' }).gaps).toEqual([])
  })
})

describe('supabase/migrations account deletion cascade (Req 5.1)', () => {
  const files = readMigrations()
  const tables = parseTables(files)
  const result = scan(tables, EXCEPTIONS)

  it('reads every migration file', () => {
    expect(files.length).toBeGreaterThanOrEqual(35)
  })

  it('checks every table with a user_id or owner_id column, and profiles.id', () => {
    console.log(
      `account-deletion cascade scan: ${result.checked.length} tables checked: ${result.checked.join(', ')}`
    )
    const withUserColumn = result.checked.filter((t) => t !== 'profiles')
    expect(withUserColumn.length).toBeGreaterThanOrEqual(25)
    expect(result.checked).toContain('profiles')
    for (const t of [
      'activities',
      'recipes',
      'ai_usage',
      'athlete_metrics',
      'strava_webhook_events',
    ]) {
      expect(result.checked).toContain(t)
    }
  })

  it('has REFERENCES auth.users(id) ON DELETE CASCADE on every user_id, owner_id and profiles.id', () => {
    expect(result.gaps).toEqual([])
  })

  it('lists no stale exception (table exists and has no cascading user_id/owner_id)', () => {
    for (const [table, reason] of Object.entries(EXCEPTIONS)) {
      expect(reason.length, `${table} needs a reason`).toBeGreaterThan(10)
      expect(tables.has(table), `${table} is not created by any migration`).toBe(true)
      const cascading = tables
        .get(table)!
        .filter((c) => USER_COLUMNS.includes(c.name) && c.cascades)
      expect(cascading, `${table} now cascades, remove it from EXCEPTIONS`).toEqual([])
    }
  })
})
