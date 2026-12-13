import { describe, it, expect } from 'vitest'
import type { LapSplit } from '@/types/activity'
import { lapPaceSPerKm, rankLaps, selectLaps } from './laps'

const lap = (lapIndex: number, durationS: number, distanceM = 1000): LapSplit => ({
  lapIndex,
  startTimeS: (lapIndex - 1) * 330,
  durationS,
  distanceM,
  avgPaceSPerKm: Math.round((durationS / distanceM) * 1000),
})

/** 8 full km laps numbered from 1, then a fast 200 m leftover lap. Laps 3 and 5 tie for fastest. */
const LAPS = [lap(1, 330), lap(2, 322), lap(3, 318), lap(4, 325), lap(5, 318), lap(6, 340), lap(7, 335), lap(8, 329), lap(9, 50, 200)]

describe('rankLaps', () => {
  it('ranks by pace, keeps the watch lap numbers, and breaks ties with the earlier lap', () => {
    const r = rankLaps(LAPS, 'fastest', 3)
    expect(r.ranked.map((l) => l.lapIndex)).toEqual([3, 5, 2])
    expect(r.fastest?.lapIndex).toBe(3)
    expect(r.slowest?.lapIndex).toBe(6)
  })

  it('leaves out the partial last lap even though its pace is the best', () => {
    // 50 s for 200 m is 4:10 /km, faster than every full lap
    expect(lapPaceSPerKm(LAPS[8])).toBe(250)
    const r = rankLaps(LAPS, 'fastest', 20)
    expect(r.excludedPartial).toBe(1)
    expect(r.ranked.map((l) => l.lapIndex)).not.toContain(9)
    expect(r.ranked).toHaveLength(8)
  })

  it('slowest puts the slowest first', () => {
    expect(rankLaps(LAPS, 'slowest', 2).ranked.map((l) => l.lapIndex)).toEqual([6, 7])
  })

  it('clamps top to 1..50 and never returns more than there are laps', () => {
    expect(rankLaps(LAPS, 'fastest', 0).ranked).toHaveLength(1)
    expect(rankLaps(LAPS, 'fastest', -4).ranked).toHaveLength(1)
    expect(rankLaps(LAPS, 'fastest', 500).ranked).toHaveLength(8)
    expect(rankLaps(LAPS, 'fastest', 2.9).ranked).toHaveLength(2)
  })

  it('ignores laps without time or distance, and does not drop short laps when fewer than 3 laps exist', () => {
    const r = rankLaps([lap(1, 0), lap(2, 300, 0), lap(3, 310)], 'fastest', 3)
    expect(r.ranked.map((l) => l.lapIndex)).toEqual([3])
    const two = rankLaps([lap(1, 330), lap(2, 60, 200)], 'fastest', 2)
    expect(two.excludedPartial).toBe(0)
    expect(two.ranked.map((l) => l.lapIndex)).toEqual([2, 1])
  })

  it('returns nothing to rank for an empty list', () => {
    expect(rankLaps([], 'fastest', 3)).toEqual({ ranked: [], excludedPartial: 0, fastest: null, slowest: null })
  })

  it('works for miles-sized or odd laps by comparing against the usual lap, not 1 km', () => {
    const miles = [lap(1, 520, 1609), lap(2, 505, 1609), lap(3, 530, 1609), lap(4, 60, 150)]
    const r = rankLaps(miles, 'fastest', 5)
    expect(r.ranked.map((l) => l.lapIndex)).toEqual([2, 1, 3])
    expect(r.excludedPartial).toBe(1)
  })
})

describe('selectLaps', () => {
  it('selects by pace and shows in lap order by default, with the rank of each lap', () => {
    const s = selectLaps(LAPS, 'fastest', 3)
    expect(s.shown.map((l) => l.lapIndex)).toEqual([2, 3, 5])
    expect([...s.ranks.entries()].sort((a, b) => a[0] - b[0])).toEqual([[2, 3], [3, 1], [5, 2]])
    expect(s.ranked.map((l) => l.lapIndex)).toEqual([3, 5, 2])
  })

  it('shows in pace order when asked, fastest first or slowest first', () => {
    expect(selectLaps(LAPS, 'fastest', 3, 'pace').shown.map((l) => l.lapIndex)).toEqual([3, 5, 2])
    expect(selectLaps(LAPS, 'slowest', 3, 'pace').shown.map((l) => l.lapIndex)).toEqual([6, 7, 1])
    expect(selectLaps(LAPS, 'slowest', 3, 'lap').shown.map((l) => l.lapIndex)).toEqual([1, 6, 7])
  })

  it('keeps the original lap numbers (from 1) and the partial-lap exclusion', () => {
    const s = selectLaps(LAPS, 'fastest', 50)
    expect(s.shown.map((l) => l.lapIndex)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(s.excludedPartial).toBe(1)
    expect(selectLaps([], 'fastest', 3).shown).toEqual([])
  })
})
