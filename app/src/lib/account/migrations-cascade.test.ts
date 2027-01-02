import { describe, expect, it } from 'vitest'
import { readMigrations } from './__migrations__'
import { EXCEPTIONS, USER_COLUMNS, parseTables, scan } from './migration-scan'

// Account deletion (spec account-deletion, Req 5.1): deleting the auth user must remove every row
// of the athlete through ON DELETE CASCADE. This test fails when a migration adds a user_id or
// owner_id column that does not cascade from auth.users, so a new table cannot silently keep data
// after an account deletion.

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
      'region_soreness',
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
