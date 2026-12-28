import 'server-only'
import type { NextResponse } from 'next/server'
import { classifySaveError, logSafe, type DbErrorLike } from '@/lib/ai/settings-errors'
import { apiError } from '@/lib/i18n/api-error'

/**
 * Logs a failed admin write (code and redacted message only) and answers with a safe, localized error.
 * A missing admin table (migration 031 not applied) gets its own message so the admin knows what to run.
 */
export async function adminDbError(label: string, error: DbErrorLike, stage: 'encrypt' | 'save', secret?: string): Promise<NextResponse> {
  const missingTable = error.code === '42P01' || error.code === 'PGRST205'
  const c = missingTable ? { code: 'db_migration_missing' as const, messageKey: 'api.adminMigrationMissing' as const, status: 500 } : classifySaveError(error, stage)
  console.error(`[admin] ${label}`, { code: c.code, pg: error.code ?? null, message: logSafe(error.message, secret) })
  return apiError(c.messageKey, c.status, { code: c.code })
}
