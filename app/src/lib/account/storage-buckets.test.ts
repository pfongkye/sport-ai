import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { HANDLED_BUCKETS, RECIPE_IMAGES_BUCKET, USER_BUCKETS } from './storage-cleanup'

const dir = resolve(__dirname, '../../../../supabase/migrations')

/** Bucket ids inserted by `INSERT INTO storage.buckets` or created with `storage.create_bucket(...)`. */
function bucketsInSql(sql: string): string[] {
  const ids: string[] = []
  const noComments = sql.replace(/--[^\n]*/g, '')
  for (const m of noComments.matchAll(
    /insert\s+into\s+storage\.buckets\s*\([^)]*\)\s*values\s*\(\s*'([^']+)'/gi
  ))
    ids.push(m[1])
  for (const m of noComments.matchAll(/storage\.create_bucket\s*\(\s*'([^']+)'/gi)) ids.push(m[1])
  return ids
}

const migrationBuckets = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .flatMap((f) => bucketsInSql(readFileSync(resolve(dir, f), 'utf8')).map((id) => ({ id, file: f })))

describe('storage buckets and account deletion (Req 5.2)', () => {
  it('finds the buckets of migrations 008 and 022', () => {
    expect(migrationBuckets.map((b) => b.id).sort()).toEqual(
      ['activities', 'audio', 'nutrition', 'recipe-images'].sort()
    )
  })

  it('handles every bucket a migration creates: in USER_BUCKETS or recipe-images', () => {
    const unhandled = migrationBuckets.filter((b) => !HANDLED_BUCKETS.includes(b.id))
    expect(
      unhandled,
      `Bucket(s) ${unhandled.map((b) => `${b.id} (${b.file})`).join(', ')} are not deleted with an account. ` +
        'Add the bucket to USER_BUCKETS in lib/account/storage-cleanup.ts (objects under <user_id>/), ' +
        'or handle it there like recipe-images.'
    ).toEqual([])
  })

  it('lists no bucket that no migration creates', () => {
    const created = migrationBuckets.map((b) => b.id)
    for (const b of HANDLED_BUCKETS) expect(created).toContain(b)
    expect([...USER_BUCKETS, RECIPE_IMAGES_BUCKET]).toEqual(HANDLED_BUCKETS)
  })

  it('detects an unhandled bucket in a new migration (the check can fail)', () => {
    const sql = `
      -- INSERT INTO storage.buckets (id, name) VALUES ('commented', 'commented');
      INSERT INTO storage.buckets (id, name, public) VALUES ('photos', 'photos', false);
      SELECT storage.create_bucket('exports');`
    expect(bucketsInSql(sql)).toEqual(['photos', 'exports'])
    expect(bucketsInSql(sql).filter((id) => !HANDLED_BUCKETS.includes(id))).toEqual([
      'photos',
      'exports',
    ])
  })
})
