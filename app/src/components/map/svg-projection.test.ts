import { describe, expect, it } from 'vitest'
import { SVG_PADDING, SVG_VIEW_SIZE, createSvgProjection, getTrackGeometry, toSvgPoints } from './svg-projection'

describe('createSvgProjection', () => {
  it('corrects x for latitude: 1 deg lng at 60N is half the width of 1 deg lat', () => {
    const wide = createSvgProjection([[0, 60], [1, 60]])
    const tall = createSvgProjection([[0, 60], [0, 61]])
    // Each fills its longest side to SVG_VIEW_SIZE; compare via one shared projection instead.
    const both = createSvgProjection([[0, 59.5], [1, 59.5], [0, 60.5]])
    const [x0] = both.project(0, 60)
    const [x1] = both.project(1, 60)
    const [, y0] = both.project(0, 60.5)
    const [, y1] = both.project(0, 59.5)
    expect((x1 - x0) / (y1 - y0)).toBeCloseTo(0.5, 1)
    expect(wide.width).toBeGreaterThan(wide.height)
    expect(tall.height).toBeGreaterThan(tall.width)
  })

  it('puts north at the top and fits the longest side', () => {
    const p = createSvgProjection([[0, 0], [0, 1]])
    expect(p.project(0, 1)[1]).toBeCloseTo(SVG_PADDING)
    expect(p.project(0, 0)[1]).toBeCloseTo(SVG_PADDING + SVG_VIEW_SIZE)
    expect(p.height).toBeCloseTo(SVG_VIEW_SIZE + 2 * SVG_PADDING)
  })

  it('handles zero height (horizontal line)', () => {
    const p = createSvgProjection([[0, 10], [1, 10]])
    expect(p.height).toBeCloseTo(2 * SVG_PADDING)
    expect(p.project(0, 10)[1]).toBeCloseTo(SVG_PADDING)
    expect(Number.isFinite(p.project(1, 10)[0])).toBe(true)
  })

  it('handles a single point and identical points', () => {
    for (const line of [[[2, 48]], [[2, 48], [2, 48]]]) {
      const p = createSvgProjection(line)
      const [x, y] = p.project(2, 48)
      expect(x).toBeCloseTo(p.width / 2)
      expect(y).toBeCloseTo(p.height / 2)
    }
  })

  it('handles empty and non-finite input', () => {
    const p = createSvgProjection([[NaN, 1]])
    expect(p.project(0, 0).every(Number.isFinite)).toBe(true)
  })
})

describe('toSvgPoints', () => {
  it('formats a polyline points attribute', () => {
    const line = [[0, 0], [1, 0]]
    const s = toSvgPoints(line, createSvgProjection(line)).split(' ')
    expect(s).toHaveLength(2)
    expect(s[0]).toMatch(/^\d+\.\d,\d+\.\d$/)
  })
})

describe('getTrackGeometry', () => {
  const line = [[0, 0], [1, 0], [1, 1]]

  it('returns the same object for the same line (not recomputed per frame)', () => {
    expect(getTrackGeometry(line)).toBe(getTrackGeometry(line))
    expect(getTrackGeometry(line).points).toBe(getTrackGeometry(line).points)
  })

  it('computes again for a different line', () => {
    expect(getTrackGeometry([...line])).not.toBe(getTrackGeometry(line))
  })

  it('matches the direct projection', () => {
    const g = getTrackGeometry(line)
    expect(g.points).toBe(toSvgPoints(line, createSvgProjection(line)))
    expect(g.start).toEqual(g.projection.project(0, 0))
    expect(g.end).toEqual(g.projection.project(1, 1))
  })

  it('handles empty and single-point lines', () => {
    expect(getTrackGeometry([])).toMatchObject({ points: '', start: null, end: null })
    expect(getTrackGeometry([[2, 3]])).toMatchObject({ points: '', end: null })
    expect(getTrackGeometry([[2, 3]]).start).not.toBeNull()
  })
})
