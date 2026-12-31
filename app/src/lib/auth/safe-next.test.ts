import { describe, expect, it } from 'vitest'
import { safeNextPath } from './safe-next'

describe('safeNextPath', () => {
  it('keeps a same-origin path with a query and a hash', () => {
    expect(safeNextPath('/settings#delete-account')).toBe('/settings#delete-account')
    expect(safeNextPath('/activities?id=1&x=%2F')).toBe('/activities?id=1&x=%2F')
  })

  it('falls back when there is no value', () => {
    expect(safeNextPath(null)).toBe('/dashboard')
    expect(safeNextPath(undefined)).toBe('/dashboard')
    expect(safeNextPath('')).toBe('/dashboard')
  })

  it.each([
    '//evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    '@evil.example',
    '.evil.example',
    'https://evil.example',
    'javascript:alert(1)',
    'settings',
    '/a\nb',
    '/a\tb',
  ])('rejects %j', (value) => {
    expect(safeNextPath(value)).toBe('/dashboard')
  })

  it('uses the given fallback', () => {
    expect(safeNextPath('//x', '/login')).toBe('/login')
  })
})
