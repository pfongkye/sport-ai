import { describe, it, expect } from 'vitest'
import { cursorFilter, decodeActivityCursor, encodeActivityCursor, paginateRows } from './cursor'

const ROW = { started_at: '2025-06-20T06:30:00.123456+00:00', id: '00000000-0000-4000-8000-000000000101' }

describe('activity cursor', () => {
  it('round-trips started_at and id exactly', () => {
    const c = encodeActivityCursor(ROW)
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeActivityCursor(c)).toEqual({ startedAt: ROW.started_at, id: ROW.id })
  })

  it('accepts a legacy plain timestamp (no id)', () => {
    expect(decodeActivityCursor('2025-06-20T06:30:00Z')).toEqual({ startedAt: '2025-06-20T06:30:00Z', id: null })
  })

  it.each([
    'garbage',
    '',
    Buffer.from('{"a":1}').toString('base64url'),
    Buffer.from('["2025-06-20T06:30:00Z"]').toString('base64url'),
    Buffer.from('["x,or(id.gt.0)","00000000-0000-4000-8000-000000000101"]').toString('base64url'),
    Buffer.from('["2025-06-20T06:30:00Z","1),id.gt.(0"]').toString('base64url'),
    Buffer.from('[1,2]').toString('base64url'),
    '2025-13-45T99:99:99Z',
  ])('rejects %j', (raw) => {
    expect(decodeActivityCursor(raw)).toBeNull()
  })

  it('builds the keyset filter', () => {
    expect(cursorFilter({ startedAt: 'T', id: 'I' })).toBe('started_at.lt.T,and(started_at.eq.T,id.lt.I)')
    expect(cursorFilter({ startedAt: 'T', id: null })).toBe('started_at.lt.T')
  })

  it('paginateRows drops the extra row and points at the last kept one', () => {
    const rows = [1, 2, 3].map((n) => ({ started_at: `2025-06-0${n}T00:00:00Z`, id: `0000000${n}` }))
    const p = paginateRows(rows, 2)
    expect(p.rows).toHaveLength(2)
    expect(decodeActivityCursor(p.nextCursor!)).toEqual({ startedAt: rows[1].started_at, id: rows[1].id })
    expect(paginateRows(rows, 3)).toEqual({ rows, nextCursor: null })
  })
})
