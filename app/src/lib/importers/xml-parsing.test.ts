import { describe, it, expect } from 'vitest'
import { parseGpx } from './gpx'
import { parseTcx } from './tcx'

// Characterization tests for the XML layer (fast-xml-parser). They pin the
// parsed output so a parser major upgrade cannot change importer results.

const gpxPt = (lat: string, lon: string, time: string, extra = '') =>
  `<trkpt lat="${lat}" lon="${lon}"><ele>100.5</ele><time>${time}</time>${extra}</trkpt>`

const gpxDoc = (body: string, head = '') =>
  `<?xml version="1.0"?><gpx version="1.1" creator="t" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">${head}${body}</gpx>`

describe('GPX parsing', () => {
  it('handles a single trk, single trkseg and a single trkpt (no arrays)', () => {
    const a = parseGpx(
      gpxDoc(`<trk><name>Solo</name><type>running</type><trkseg>${gpxPt('45.5', '5.25', '2026-10-06T08:00:00Z')}</trkseg></trk>`)
    )
    expect(a.source).toBe('upload_gpx')
    expect(a.sportType).toBe('run')
    expect(a.notes).toBe('Solo')
    expect(a.startedAt.toISOString()).toBe('2026-10-06T08:00:00.000Z')
    expect(a.rawData).toEqual({ format: 'gpx', pointCount: 1 })
    const latlng = a.streams.find((s) => s.type === 'latlng')!
    expect(latlng.data).toEqual([{ t: 0, v: [45.5, 5.25] }])
    expect(a.streams.find((s) => s.type === 'altitude')!.data).toEqual([{ t: 0, v: 100.5 }])
    expect(a.durationS).toBeUndefined()
    expect(a.distanceM).toBeUndefined()
  })

  it('merges several trkseg and many trkpt, computing time offsets, distance and pace', () => {
    const a = parseGpx(
      gpxDoc(
        `<trk><trkseg>${gpxPt('45.000', '5', '2026-10-06T08:00:00Z')}${gpxPt('45.001', '5', '2026-10-06T08:00:30Z')}</trkseg>` +
          `<trkseg>${gpxPt('45.002', '5', '2026-10-06T08:01:00Z')}</trkseg></trk>`
      )
    )
    expect(a.rawData).toEqual({ format: 'gpx', pointCount: 3 })
    const latlng = a.streams.find((s) => s.type === 'latlng')!.data
    expect(latlng.map((p) => p.t)).toEqual([0, 30, 60])
    expect(a.durationS).toBe(60)
    expect(a.distanceM).toBeCloseTo(222.4, 1)
    expect(a.avgPaceSPerKm).toBe(270)
    expect(a.streams.find((s) => s.type === 'pace')!.data).toEqual([
      { t: 30, v: 270 },
      { t: 60, v: 270 },
    ])
  })

  it('uses only the first trk when there are several', () => {
    const a = parseGpx(
      gpxDoc(
        `<trk><name>First</name><trkseg>${gpxPt('45', '5', '2026-10-06T08:00:00Z')}</trkseg></trk>` +
          `<trk><name>Second</name><trkseg>${gpxPt('46', '6', '2026-10-06T09:00:00Z')}</trkseg></trk>`
      )
    )
    expect(a.notes).toBe('First')
    expect(a.rawData).toEqual({ format: 'gpx', pointCount: 1 })
  })

  it('reads sport from metadata type when the trk has none', () => {
    const a = parseGpx(
      gpxDoc(`<trk><trkseg>${gpxPt('45', '5', '2026-10-06T08:00:00Z')}</trkseg></trk>`, '<metadata><type>cycling</type></metadata>')
    )
    expect(a.sportType).toBe('cycle')
  })

  it('reads heart rate and cadence from TrackPointExtension, as numbers', () => {
    const ext = (hr: number, cad: number) =>
      `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${hr}</gpxtpx:hr><gpxtpx:cad>${cad}</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions>`
    const a = parseGpx(
      gpxDoc(
        `<trk><trkseg>${gpxPt('45', '5', '2026-10-06T08:00:00Z', ext(140, 80))}${gpxPt('45.001', '5', '2026-10-06T08:00:10Z', ext(160, 90))}</trkseg></trk>`
      )
    )
    expect(a.streams.find((s) => s.type === 'heartrate')!.data).toEqual([
      { t: 0, v: 140 },
      { t: 10, v: 160 },
    ])
    expect(a.streams.find((s) => s.type === 'cadence')!.data).toEqual([
      { t: 0, v: 80 },
      { t: 10, v: 90 },
    ])
    expect(a.avgHrBpm).toBe(150)
    expect(a.maxHrBpm).toBe(160)
    expect(a.avgCadenceRpm).toBe(85)
  })

  it('reads flattened extensions (hr directly under extensions)', () => {
    const a = parseGpx(
      gpxDoc(
        `<trk><trkseg>${gpxPt('45', '5', '2026-10-06T08:00:00Z', '<extensions><hr>133</hr></extensions>')}</trkseg></trk>`
      )
    )
    expect(a.streams.find((s) => s.type === 'heartrate')!.data).toEqual([{ t: 0, v: 133 }])
  })

  it('keeps negative and signed coordinates', () => {
    const a = parseGpx(gpxDoc(`<trk><trkseg>${gpxPt('-33.86', '-151.2', '2026-10-06T08:00:00Z')}</trkseg></trk>`))
    expect(a.streams.find((s) => s.type === 'latlng')!.data[0].v).toEqual([-33.86, -151.2])
  })

  it('rejects a GPX without track points', () => {
    expect(() => parseGpx(gpxDoc('<trk><name>x</name></trk>'))).toThrow('GPX file contains no track points')
    expect(() => parseGpx(gpxDoc(''))).toThrow('no track points')
  })

  it('rejects empty and non-XML input', () => {
    expect(() => parseGpx('')).toThrow()
    expect(() => parseGpx('not xml at all')).toThrow()
  })

  it('does not throw anything but a plain Error on truncated XML', () => {
    const xml = gpxDoc(`<trk><trkseg>${gpxPt('45', '5', '2026-10-06T08:00:00Z')}</trkseg></trk>`).slice(0, -40)
    let result: unknown
    try {
      result = parseGpx(xml)
    } catch (e) {
      expect(e).toBeInstanceOf(Error)
    }
    // Either outcome is acceptable, but must not hang or crash the process.
    expect(result === undefined || typeof result === 'object').toBe(true)
  })

  it('stays bounded on billion-laughs style entity input', () => {
    const lols = Array.from({ length: 9 }, (_, i) => {
      const prev = i === 0 ? 'lol' : `&l${i - 1};`
      return `<!ENTITY l${i} "${prev.repeat(10)}">`
    }).join('')
    const xml =
      `<?xml version="1.0"?><!DOCTYPE gpx [<!ENTITY lol "lol">${lols}]>` +
      gpxDoc(`<trk><name>&l8;</name><trkseg>${gpxPt('45', '5', '2026-10-06T08:00:00Z')}</trkseg></trk>`)
    const t0 = Date.now()
    let notes: string | undefined
    try {
      notes = parseGpx(xml).notes
    } catch {
      // rejecting is fine
    }
    expect(Date.now() - t0).toBeLessThan(2000)
    // Never expands to the 10^9 character payload.
    expect(String(notes ?? '').length).toBeLessThan(100_000)
  })

  it('handles many numeric character references quickly', () => {
    const name = '&#65;'.repeat(50_000)
    const t0 = Date.now()
    let notes: string | undefined
    try {
      notes = parseGpx(
        gpxDoc(`<trk><name>${name}</name><trkseg>${gpxPt('45', '5', '2026-10-06T08:00:00Z')}</trkseg></trk>`)
      ).notes
    } catch {
      // rejecting is fine
    }
    expect(Date.now() - t0).toBeLessThan(3000)
    expect(String(notes ?? '').length).toBeLessThanOrEqual(250_000)
  })

  it('parses a large GPX with many points in reasonable time', () => {
    const pts = Array.from({ length: 5000 }, (_, i) =>
      gpxPt((45 + i * 0.00001).toFixed(5), '5', new Date(Date.UTC(2026, 9, 6, 8, 0, i)).toISOString())
    ).join('')
    const t0 = Date.now()
    const a = parseGpx(gpxDoc(`<trk><trkseg>${pts}</trkseg></trk>`))
    expect(Date.now() - t0).toBeLessThan(3000)
    expect(a.rawData).toEqual({ format: 'gpx', pointCount: 5000 })
    expect(a.durationS).toBe(4999)
  })
})

const tp = (time: string, extra = '') => `<Trackpoint><Time>${time}</Time>${extra}</Trackpoint>`
const pos = (lat: number, lon: number) =>
  `<Position><LatitudeDegrees>${lat}</LatitudeDegrees><LongitudeDegrees>${lon}</LongitudeDegrees></Position>`
const tcxDoc = (activities: string) =>
  `<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2"><Activities>${activities}</Activities></TrainingCenterDatabase>`

describe('TCX parsing', () => {
  it('handles a single Activity, single Lap and single Trackpoint (no arrays)', () => {
    const a = parseTcx(
      tcxDoc(
        `<Activity Sport="Cycling"><Id>2026-10-06T08:00:00Z</Id><Lap StartTime="2026-10-06T08:00:00Z"><TotalTimeSeconds>60</TotalTimeSeconds><DistanceMeters>500</DistanceMeters><Calories>20</Calories><Track>${tp('2026-10-06T08:00:00Z', pos(45.5, 5.25) + '<AltitudeMeters>200.5</AltitudeMeters><HeartRateBpm><Value>120</Value></HeartRateBpm>')}</Track></Lap></Activity>`
      )
    )
    expect(a.source).toBe('upload_tcx')
    expect(a.sportType).toBe('cycle')
    expect(a.startedAt.toISOString()).toBe('2026-10-06T08:00:00.000Z')
    expect(a.durationS).toBe(60)
    expect(a.distanceM).toBe(500)
    expect(a.caloriesKcal).toBe(20)
    expect(a.avgPaceSPerKm).toBe(120)
    expect(a.rawData).toMatchObject({ format: 'tcx', lapCount: 1 })
    expect(a.streams.find((s) => s.type === 'latlng')!.data).toEqual([{ t: 0, v: [45.5, 5.25] }])
    expect(a.streams.find((s) => s.type === 'altitude')!.data).toEqual([{ t: 0, v: 200.5 }])
    expect(a.streams.find((s) => s.type === 'heartrate')!.data).toEqual([{ t: 0, v: 120 }])
  })

  it('sums several laps, reads many trackpoints and computes pace from distance', () => {
    const lap = (start: string, pts: string) =>
      `<Lap StartTime="${start}"><TotalTimeSeconds>100</TotalTimeSeconds><DistanceMeters>400</DistanceMeters><Calories>10</Calories><Track>${pts}</Track></Lap>`
    const a = parseTcx(
      tcxDoc(
        `<Activity Sport="Running"><Id>2026-10-06T08:00:00Z</Id>` +
          lap(
            '2026-10-06T08:00:00Z',
            tp('2026-10-06T08:00:00Z', pos(45, 5) + '<DistanceMeters>0</DistanceMeters>') +
              tp('2026-10-06T08:00:10Z', pos(45.001, 5) + '<DistanceMeters>40</DistanceMeters>')
          ) +
          lap('2026-10-06T08:01:40Z', tp('2026-10-06T08:01:50Z', pos(45.002, 5) + '<DistanceMeters>80</DistanceMeters>')) +
          `</Activity>`
      )
    )
    expect(a.durationS).toBe(200)
    expect(a.distanceM).toBe(800)
    expect(a.caloriesKcal).toBe(20)
    expect(a.rawData).toMatchObject({ format: 'tcx', lapCount: 2 })
    expect(a.streams.find((s) => s.type === 'latlng')!.data.map((p) => p.t)).toEqual([0, 10, 110])
    expect(a.streams.find((s) => s.type === 'pace')!.data).toEqual([
      { t: 10, v: 250 },
      { t: 110, v: 2500 },
    ])
  })

  it('uses the first Activity when there are several', () => {
    const act = (sport: string, id: string) =>
      `<Activity Sport="${sport}"><Id>${id}</Id><Lap StartTime="${id}"><TotalTimeSeconds>10</TotalTimeSeconds><DistanceMeters>30</DistanceMeters><Track>${tp(id, pos(45, 5))}</Track></Lap></Activity>`
    const a = parseTcx(tcxDoc(act('Running', '2026-10-06T08:00:00Z') + act('Biking', '2026-10-07T08:00:00Z')))
    expect(a.sportType).toBe('run')
    expect(a.startedAt.toISOString()).toBe('2026-10-06T08:00:00.000Z')
  })

  it('falls back to the first lap StartTime when Id is missing', () => {
    const a = parseTcx(
      tcxDoc(
        `<Activity Sport="Running"><Lap StartTime="2026-10-06T08:00:00Z"><TotalTimeSeconds>10</TotalTimeSeconds><Track>${tp('2026-10-06T08:00:00Z', pos(45, 5))}</Track></Lap></Activity>`
      )
    )
    expect(a.startedAt.toISOString()).toBe('2026-10-06T08:00:00.000Z')
  })

  it('reads cadence from Cadence, ns3:TPX RunCadence and un-prefixed TPX', () => {
    const run = (extra: string) =>
      parseTcx(
        tcxDoc(
          `<Activity Sport="Running"><Id>2026-10-06T08:00:00Z</Id><Lap StartTime="2026-10-06T08:00:00Z"><TotalTimeSeconds>10</TotalTimeSeconds><Track>${tp('2026-10-06T08:00:00Z', pos(45, 5) + extra)}</Track></Lap></Activity>`
        )
      ).streams.find((s) => s.type === 'cadence')!.data
    expect(run('<Cadence>85</Cadence>')).toEqual([{ t: 0, v: 85 }])
    expect(run('<Extensions><ns3:TPX><ns3:RunCadence>88</ns3:RunCadence></ns3:TPX></Extensions>')).toEqual([{ t: 0, v: 88 }])
    expect(run('<Extensions><TPX><RunCadence>90</RunCadence></TPX></Extensions>')).toEqual([{ t: 0, v: 90 }])
  })

  it('reads lap heart rate values and heart-rate-only trackpoints', () => {
    const a = parseTcx(
      tcxDoc(
        `<Activity Sport="Other"><Id>2026-10-06T08:00:00Z</Id><Lap StartTime="2026-10-06T08:00:00Z"><TotalTimeSeconds>20</TotalTimeSeconds><DistanceMeters>0</DistanceMeters><AverageHeartRateBpm><Value>140</Value></AverageHeartRateBpm><MaximumHeartRateBpm><Value>170</Value></MaximumHeartRateBpm><Track>${tp('2026-10-06T08:00:00Z', '<HeartRateBpm><Value>130</Value></HeartRateBpm>')}${tp('2026-10-06T08:00:10Z', '<HeartRateBpm><Value>150</Value></HeartRateBpm>')}</Track></Lap></Activity>`
      )
    )
    expect(a.avgHrBpm).toBe(140)
    expect(a.maxHrBpm).toBe(150)
    expect(a.streams.find((s) => s.type === 'latlng')).toBeUndefined()
    expect((a.rawData as { laps: Array<Record<string, number>> }).laps[0]).toMatchObject({ avgHrBpm: 140, maxHrBpm: 170 })
  })

  it('rejects TCX without Activity, without laps, and without usable trackpoints', () => {
    expect(() => parseTcx(tcxDoc(''))).toThrow('TCX file contains no Activity')
    expect(() => parseTcx(tcxDoc('<Activity Sport="Running"><Id>2026-10-06T08:00:00Z</Id></Activity>'))).toThrow(
      'TCX Activity contains no laps'
    )
    expect(() =>
      parseTcx(
        tcxDoc(
          '<Activity Sport="Running"><Id>2026-10-06T08:00:00Z</Id><Lap StartTime="2026-10-06T08:00:00Z"><TotalTimeSeconds>5</TotalTimeSeconds></Lap></Activity>'
        )
      )
    ).toThrow('TCX file contains no usable trackpoints')
  })

  it('rejects empty and non-XML input', () => {
    expect(() => parseTcx('')).toThrow()
    expect(() => parseTcx('garbage')).toThrow()
  })

  it('stays bounded on billion-laughs style entity input', () => {
    const lols = Array.from({ length: 9 }, (_, i) => {
      const prev = i === 0 ? 'lol' : `&l${i - 1};`
      return `<!ENTITY l${i} "${prev.repeat(10)}">`
    }).join('')
    const xml =
      `<?xml version="1.0"?><!DOCTYPE TrainingCenterDatabase [<!ENTITY lol "lol">${lols}]>` +
      tcxDoc(
        `<Activity Sport="&l8;"><Id>2026-10-06T08:00:00Z</Id><Lap StartTime="2026-10-06T08:00:00Z"><TotalTimeSeconds>10</TotalTimeSeconds><Track>${tp('2026-10-06T08:00:00Z', pos(45, 5))}</Track></Lap></Activity>`
      )
    const t0 = Date.now()
    try {
      parseTcx(xml)
    } catch {
      // rejecting is fine
    }
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  it('does not hang on a long unterminated attribute run', () => {
    const t0 = Date.now()
    try {
      parseTcx('<TrainingCenterDatabase ' + ' '.repeat(100_000) + '=>')
    } catch {
      // rejecting is fine
    }
    expect(Date.now() - t0).toBeLessThan(2000)
  })
})
