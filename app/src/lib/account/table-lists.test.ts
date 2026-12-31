import { describe, expect, it } from 'vitest'
import { TABLE_SPECS } from './full-export'
import { USER_TABLES } from './delete-account'
import { readMigrations } from './__migrations__'
import { EXCEPTIONS, parseTables, scan, userTableColumns } from './migration-scan'

// One source of truth: the migrations. USER_TABLES (delete-account.ts, post-deletion check) and
// TABLE_SPECS (full-export.ts) are constants because the runtime must not read migration files.
// These tests fail as soon as either list drifts from the migrations, so a new table has to be
// added to both lists (or to a documented exception below) in the same change.

/**
 * Tables with a user_id/owner_id column (or profiles.id) that the export leaves out, with the reason.
 * Each entry must be found by the scan and must not be in TABLE_SPECS (a stale entry fails).
 */
const EXPORT_SKIPPED: Record<string, string> = {
  strava_webhook_events:
    'owner_id is a Strava athlete id; server-side event queue, no athlete content',
}

/** Tables without an owner column that belong to the athlete through an owned row. */
const EXPORT_EXTRA: Record<string, string> = {
  recipe_translations: 'no owner column; rows belong to the recipes the athlete owns',
}

const tables = parseTables(readMigrations())

describe('USER_TABLES and the migrations', () => {
  it('equals the columns that reference auth.users(id), minus the documented exceptions', () => {
    const scanned = userTableColumns(tables).filter((tc) => !(tc.split('.')[0] in EXCEPTIONS))
    const listed = USER_TABLES.map((t) => `${t.table}.${t.column}`).sort()
    expect(listed).toEqual(scanned)
  })
})

describe('TABLE_SPECS and the migrations', () => {
  const specNames = new Set(TABLE_SPECS.map((s) => s.name))
  // Every table with a user_id/owner_id column or profiles.id, as the cascade scan sees it.
  const owned = scan(tables, EXCEPTIONS).checked

  it('covers every table that holds the athlete rows, minus the documented skips', () => {
    const missing = owned.filter((t) => !specNames.has(t) && !(t in EXPORT_SKIPPED))
    expect(missing).toEqual([])
    expect(owned.length).toBeGreaterThan(20)
  })

  it('covers every table of USER_TABLES', () => {
    const missing = USER_TABLES.map((t) => t.table).filter((t) => !specNames.has(t))
    expect(missing).toEqual([])
  })

  it('exports no table the migrations do not create as owned, besides the documented extras', () => {
    const known = new Set([...owned, ...Object.keys(EXPORT_EXTRA)])
    expect([...specNames].filter((t) => !known.has(t))).toEqual([])
  })

  it('lists no stale skip or extra', () => {
    for (const [table, reason] of Object.entries({ ...EXPORT_SKIPPED, ...EXPORT_EXTRA })) {
      expect(reason.length, `${table} needs a reason`).toBeGreaterThan(10)
      expect(tables.has(table), `${table} is not created by any migration`).toBe(true)
    }
    for (const table of Object.keys(EXPORT_SKIPPED)) {
      expect(owned, `${table} is not an owned table`).toContain(table)
      expect(specNames.has(table), `${table} is exported, remove it from EXPORT_SKIPPED`).toBe(false)
    }
    for (const table of Object.keys(EXPORT_EXTRA)) {
      expect(specNames.has(table), `${table} is not exported`).toBe(true)
    }
  })
})
