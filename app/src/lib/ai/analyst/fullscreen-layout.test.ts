import { describe, expect, it } from 'vitest'
import { fullscreenBoxStyle, needsRotation } from './fullscreen-layout'

describe('needsRotation', () => {
  it('rotates only a portrait viewport once the lock attempt has settled', () => {
    expect(needsRotation(true, true)).toBe(true)
    expect(needsRotation(true, false)).toBe(false) // lock still pending: avoid a flash of rotation
    expect(needsRotation(false, true)).toBe(false) // landscape already (locked or turned by hand)
    expect(needsRotation(false, false)).toBe(false)
    expect(needsRotation(true, true, false)).toBe(false) // desktop or tablet portrait window
  })
})

describe('fullscreenBoxStyle', () => {
  it('fills the viewport without a transform when not rotated', () => {
    expect(fullscreenBoxStyle(false)).toEqual({ position: 'absolute', inset: 0 })
  })
  it('swaps width and height and turns 90 degrees clockwise when rotated', () => {
    const s = fullscreenBoxStyle(true)
    expect(s.width).toBe('100dvh')
    expect(s.height).toBe('100dvw')
    expect(s.transform).toBe('rotate(90deg)')
    expect(s.left).toBe('100dvw')
  })
})
