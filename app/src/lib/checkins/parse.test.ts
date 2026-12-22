import { describe, it, expect } from 'vitest'
import { parseCheckin } from './parse'

const today = '2026-05-13'

describe('parseCheckin', () => {
  it('accepts a minimal body and defaults the date to today', () => {
    expect(parseCheckin({ mood: 3, energy: 4, soreness: 1 }, today)).toEqual({
      ok: true,
      value: { date: today, mood: 3, energy: 4, soreness: 1, sleep_h: null, notes: null },
    })
  })
  it('allows tomorrow (time zone slack) but not later', () => {
    const b = { mood: 3, energy: 3, soreness: 3 }
    expect(parseCheckin({ ...b, date: '2026-05-14' }, today).ok).toBe(true)
    expect(parseCheckin({ ...b, date: '2026-05-15' }, today)).toEqual({
      ok: false,
      key: 'api.checkinDateInvalid',
    })
  })
  it('rejects non-objects', () => {
    expect(parseCheckin(null, today)).toEqual({ ok: false, key: 'api.checkinInvalid' })
    expect(parseCheckin('x', today).ok).toBe(false)
  })
  it('blank notes become null', () => {
    const r = parseCheckin({ mood: 3, energy: 3, soreness: 3, notes: '   ' }, today)
    expect(r.ok && r.value.notes).toBeNull()
  })
})
