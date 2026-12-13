import { describe, it, expect } from 'vitest'
import { parseTcx } from './tcx'
import { stravaLapsToSplits, stravaToNormalized } from './strava'
import type { StravaActivity, StravaLap } from '@/lib/integrations/strava/client'

const tcx = `<?xml version="1.0"?>
<TrainingCenterDatabase><Activities><Activity Sport="Running"><Id>2026-10-06T08:00:00Z</Id>
<Lap StartTime="2026-10-06T08:00:00Z"><TotalTimeSeconds>300</TotalTimeSeconds><DistanceMeters>1000</DistanceMeters>
<AverageHeartRateBpm><Value>150</Value></AverageHeartRateBpm><MaximumHeartRateBpm><Value>160</Value></MaximumHeartRateBpm>
<Track><Trackpoint><Time>2026-10-06T08:00:00Z</Time><Position><LatitudeDegrees>45</LatitudeDegrees><LongitudeDegrees>5</LongitudeDegrees></Position><HeartRateBpm><Value>148</Value></HeartRateBpm></Trackpoint></Track></Lap>
<Lap StartTime="2026-10-06T08:05:00Z"><TotalTimeSeconds>280</TotalTimeSeconds><DistanceMeters>1000</DistanceMeters>
<Track><Trackpoint><Time>2026-10-06T08:05:00Z</Time><Position><LatitudeDegrees>45.01</LatitudeDegrees><LongitudeDegrees>5</LongitudeDegrees></Position><HeartRateBpm><Value>155</Value></HeartRateBpm></Trackpoint></Track></Lap>
</Activity></Activities></TrainingCenterDatabase>`

describe('TCX laps', () => {
  it('stores each lap with its start offset, duration, distance, pace and heart rate', () => {
    const a = parseTcx(tcx)
    const laps = (a.rawData as { laps: Array<Record<string, number>> }).laps
    expect(laps).toHaveLength(2)
    expect(laps[0]).toMatchObject({ lapIndex: 1, startTimeS: 0, durationS: 300, distanceM: 1000, avgPaceSPerKm: 300, avgHrBpm: 150, maxHrBpm: 160 })
    expect(laps[1]).toMatchObject({ lapIndex: 2, startTimeS: 300, durationS: 280, avgPaceSPerKm: 280 })
    expect(laps[1].avgHrBpm).toBeUndefined()
  })
})

describe('Strava laps', () => {
  const lap = (i: number, start: string, extra: Partial<StravaLap> = {}): StravaLap => ({
    lap_index: i,
    start_date: start,
    elapsed_time: 240,
    moving_time: 238,
    distance: 1000,
    average_heartrate: 160.4,
    ...extra,
  })

  it('converts laps to offsets from the activity start', () => {
    const splits = stravaLapsToSplits(
      [lap(1, '2026-10-06T08:00:00Z'), lap(2, '2026-10-06T08:04:00Z', { total_elevation_gain: 3.26 })],
      new Date('2026-10-06T08:00:00Z')
    )
    expect(splits[0]).toMatchObject({ lapIndex: 1, startTimeS: 0, durationS: 238, distanceM: 1000, avgPaceSPerKm: 238, avgHrBpm: 160 })
    expect(splits[1]).toMatchObject({ lapIndex: 2, startTimeS: 240, elevationGainM: 3.3 })
  })

  it('numbers laps 1..N in start order even when Strava lap_index starts at 0', () => {
    const splits = stravaLapsToSplits(
      [lap(1, '2026-10-06T08:04:00Z'), lap(0, '2026-10-06T08:00:00Z')],
      new Date('2026-10-06T08:00:00Z')
    )
    expect(splits.map((x) => [x.lapIndex, x.startTimeS])).toEqual([[1, 0], [2, 240]])
  })

  it('keeps laps in raw_data only when they were fetched', () => {
    const act = { id: 1, name: 'Run', type: 'Run', start_date: '2026-10-06T08:00:00Z', elapsed_time: 240, moving_time: 238, distance: 1000 } as StravaActivity
    expect((stravaToNormalized(act).rawData as { laps?: unknown }).laps).toBeUndefined()
    expect((stravaToNormalized(act, undefined, []).rawData as { laps?: unknown }).laps).toBeUndefined()
    const withLaps = stravaToNormalized(act, undefined, [lap(1, '2026-10-06T08:00:00Z')])
    expect((withLaps.rawData as { laps: unknown[] }).laps).toHaveLength(1)
  })
})
