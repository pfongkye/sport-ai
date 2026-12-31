import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

// Test helper: reads supabase/migrations from the repository. Never import it from runtime code.
const migrationsDir = resolve(__dirname, '../../../../supabase/migrations')

export function readMigrations(): { name: string; sql: string }[] {
  return readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, sql: readFileSync(resolve(migrationsDir, name), 'utf8') }))
}
