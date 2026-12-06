import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { seedRecipesSql, SEED_SQL_BEGIN, SEED_SQL_END } from './seed-sql'

const MIGRATION = resolve(__dirname, '../../../../supabase/migrations/021_recipes.sql')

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
