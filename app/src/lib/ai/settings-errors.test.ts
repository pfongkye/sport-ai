import { describe, it, expect } from 'vitest'
import { classifySaveError, logSafe } from './settings-errors'

describe('classifySaveError', () => {
  it.each([
    [{ code: '23514', message: 'violates check constraint "user_settings_ai_provider_check"' }, 'db_migration_missing'],
    [{ code: '23514', message: 'violates check constraint "other_check"' }, 'db_error'],
    [{ code: '23514' }, 'db_error'],
    [{ code: '42501' }, 'db_permission'],
    [{ code: '42703' }, 'db_schema'],
    [{ code: 'PGRST204' }, 'db_schema'],
    [{ code: '57014' }, 'db_error'],
    [{}, 'db_error'],
  ])('save %j -> %s', (err, code) => {
    expect(classifySaveError(err, 'save')).toMatchObject({ code, status: 500 })
  })

  it.each([
    [{ code: 'P0001', message: 'app.encryption_key not set' }, 'encryption_unavailable'],
    [{ code: '42883' }, 'encryption_unavailable'],
    [{ code: 'PGRST202' }, 'encryption_unavailable'],
    [{ code: '42501' }, 'encryption_unavailable'],
    [{ code: 'XX000', message: 'pgcrypto boom' }, 'encryption_failed'],
  ])('encrypt %j -> %s', (err, code) => {
    expect(classifySaveError(err, 'encrypt')).toMatchObject({ code, messageKey: 'api.aiEncryptFailed' })
  })
})

describe('logSafe', () => {
  it('redacts the secret', () => {
    expect(logSafe('bad value sk-123456789 here', 'sk-123456789')).toBe('bad value [redacted] here')
    expect(logSafe(null)).toBe('')
  })
})
