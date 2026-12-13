import { describe, it, expect } from 'vitest'
import { readStoredLaps } from './load'

describe('readStoredLaps', () => {
  it('numbers laps 1..N in the order they were run, whatever was stored (Strava lap_index starts at 0)', () => {
    const stored = { laps: [
      { lapIndex: 0, startTimeS: 0, durationS: 622, distanceM: 2160 },
      { lapIndex: 1, startTimeS: 622, durationS: 578, distanceM: 1720 },
      { lapIndex: 2, startTimeS: 1200, durationS: 668, distanceM: 2440 },
    ] }
    expect(readStoredLaps(stored).map((l) => [l.lapIndex, l.distanceM])).toEqual([[1, 2160], [2, 1720], [3, 2440]])
  })

  it('orders by start time and renumbers gaps and duplicates', () => {
    const stored = { laps: [
      { lapIndex: 7, startTimeS: 600, durationS: 300, distanceM: 1000 },
      { lapIndex: 2, startTimeS: 0, durationS: 300, distanceM: 1000 },
      { lapIndex: 2, startTimeS: 300, durationS: 300, distanceM: 1000 },
    ] }
    expect(readStoredLaps(stored).map((l) => [l.lapIndex, l.startTimeS])).toEqual([[1, 0], [2, 300], [3, 600]])
  })

  it('drops malformed entries and handles missing data', () => {
    expect(readStoredLaps({ laps: [{ lapIndex: 1 }, null, 'x', { lapIndex: 1, startTimeS: 0, durationS: 300, distanceM: 1000 }] })).toHaveLength(1)
    expect(readStoredLaps(null)).toEqual([])
    expect(readStoredLaps({ laps: 'x' })).toEqual([])
  })
})
