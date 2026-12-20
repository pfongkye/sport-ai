import type { DictKey } from '@/lib/i18n/dictionaries/en'

export type SaveErrorCode =
  | 'encryption_unavailable'
  | 'encryption_failed'
  | 'db_migration_missing'
  | 'db_permission'
  | 'db_schema'
  | 'db_error'
  | 'settings_row_missing'

export interface ClassifiedError {
  code: SaveErrorCode
  messageKey: DictKey
  status: number
}

export interface DbErrorLike {
  code?: string | null
  message?: string | null
}

/** Which call failed: the encrypt_api_key RPC or the user_settings write. */
export type SaveStage = 'encrypt' | 'save'

/**
 * Maps a Postgres/PostgREST error to a safe machine code, a dictionary key and a status.
 * Only the code and message are inspected, never returned to the browser.
 */
export function classifySaveError(error: DbErrorLike, stage: SaveStage): ClassifiedError {
  const code = error.code ?? ''
  const message = error.message ?? ''
  if (stage === 'encrypt') {
    const unavailable =
      /app\.encryption_key not set/i.test(message) || code === '42883' || code === 'PGRST202' || code === '42501'
    return {
      code: unavailable ? 'encryption_unavailable' : 'encryption_failed',
      messageKey: 'api.aiEncryptFailed',
      status: 500,
    }
  }
  // Only the ai_provider check (migration 025) means a missing migration; other check violations are generic.
  if (code === '23514' && /ai_provider/i.test(message)) return { code: 'db_migration_missing', messageKey: 'api.aiMigrationMissing', status: 500 }
  if (code === '42501') return { code: 'db_permission', messageKey: 'api.aiDbPermission', status: 500 }
  if (code === '42703' || code === 'PGRST204') return { code: 'db_schema', messageKey: 'api.aiDbSchema', status: 500 }
  return { code: 'db_error', messageKey: 'api.aiSaveFailed', status: 500 }
}

export const ROW_MISSING: ClassifiedError = {
  code: 'settings_row_missing',
  messageKey: 'api.aiSettingsRowMissing',
  status: 404,
}

/** Database error text for the server log, with the API key removed if it ever appears in it. */
export function logSafe(text: string | null | undefined, secret?: string): string {
  const out = text ?? ''
  return secret ? out.split(secret).join('[redacted]') : out
}
