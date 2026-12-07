import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  seedRecipesSql,
  seedTranslationsSql,
  SEED_SQL_BEGIN,
  SEED_SQL_END,
  TRANSLATIONS_SQL_BEGIN,
  TRANSLATIONS_SQL_END,
} from './seed-sql'

const MIGRATION = resolve(__dirname, '../../../../supabase/migrations/021_recipes.sql')
const TRANSLATIONS_MIGRATION = resolve(__dirname, '../../../../supabase/migrations/023_recipe_translations.sql')

function block(sql: string): string {
  const start = sql.indexOf(SEED_SQL_BEGIN)
  const end = sql.indexOf(SEED_SQL_END)
  if (start < 0 || end < 0) throw new Error('seed markers missing in 021_recipes.sql')
  return sql.slice(start, end + SEED_SQL_END.length)
}

describe('021_recipes.sql seed block', () => {
  it('matches seed-recipes.ts', () => {
    const sql = readFileSync(MIGRATION, 'utf8')
    if (process.env.UPDATE_SEED_SQL === '1') {
      writeFileSync(
        MIGRATION,
        sql.replace(block(sql), () => seedRecipesSql())
      )
      return
    }
    expect(
      block(sql),
      'run: UPDATE_SEED_SQL=1 npx vitest run src/lib/nutrition/seed-sql.test.ts'
    ).toBe(seedRecipesSql())
  })

  it('enables RLS on every new table', () => {
    const sql = readFileSync(MIGRATION, 'utf8')
    const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1])
    expect(tables.sort()).toEqual([
      'recipe_likes',
      'recipe_suggestions',
      'recipes',
      'user_nutrition_preferences',
    ])
    for (const t of tables)
      expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`)
  })
})

describe('023_recipe_translations.sql', () => {
  const sql = () => readFileSync(TRANSLATIONS_MIGRATION, 'utf8')
  const tblock = (text: string) => {
    const start = text.indexOf(TRANSLATIONS_SQL_BEGIN)
    const end = text.indexOf(TRANSLATIONS_SQL_END)
    if (start < 0 || end < 0) throw new Error('translation markers missing in 023_recipe_translations.sql')
    return text.slice(start, end + TRANSLATIONS_SQL_END.length)
  }

  it('French seed block matches seed-recipes-fr.ts', () => {
    const text = sql()
    if (process.env.UPDATE_SEED_SQL === '1') {
      writeFileSync(
        TRANSLATIONS_MIGRATION,
        text.replace(tblock(text), () => seedTranslationsSql())
      )
      return
    }
    expect(
      tblock(text),
      'run: UPDATE_SEED_SQL=1 npx vitest run src/lib/nutrition/seed-sql.test.ts'
    ).toBe(seedTranslationsSql())
  })

  it('enables RLS on every new table and has no user write policy', () => {
    const text = sql()
    const tables = [...text.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1])
    expect(tables.sort()).toEqual(['recipe_translation_jobs', 'recipe_translations'])
    for (const t of tables) expect(text).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`)
    expect(text).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL)/)
  })

  it('is re-runnable inside the wrapping transaction of migrate.sh', () => {
    const text = sql()
    // migrate.sh skips the transaction for these (see needs_no_transaction in deploy/gcp/lib)
    expect(text).not.toMatch(/^\s*(begin|commit|start\s+transaction)\s*;|concurrently|add\s+value/im)
    expect(text).not.toMatch(/CREATE (UNIQUE )?INDEX (?!IF NOT EXISTS)/)
    expect(text).not.toMatch(/CREATE TABLE (?!IF NOT EXISTS)/)
    expect(text).toContain('ADD COLUMN IF NOT EXISTS base_locale')
    for (const m of text.matchAll(/CREATE POLICY "([^"]+)"/g)) {
      expect(text).toContain(`DROP POLICY IF EXISTS "${m[1]}"`)
    }
  })
})
