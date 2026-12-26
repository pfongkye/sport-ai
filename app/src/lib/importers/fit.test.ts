import { describe, it, expect } from 'vitest'
import { parseFit } from './fit'

// Minimal FIT writer so the tests need no binary fixture. Little-endian, no compressed timestamps.
const U8 = 0x02
const U16 = 0x84
const S32 = 0x85
const U32 = 0x86
const ENUM = 0x00
const SIZE: Record<number, number> = { [U8]: 1, [U16]: 2, [S32]: 4, [U32]: 4, [ENUM]: 1 }

type Field = [num: number, base: number, value: number]

function crc16(bytes: number[]): number {
  const t = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400]
  let crc = 0
  for (const b of bytes) {
    let tmp = t[crc & 0xf]
    crc = (crc >> 4) & 0x0fff
    crc = crc ^ tmp ^ t[b & 0xf]
    tmp = t[crc & 0xf]
    crc = (crc >> 4) & 0x0fff
    crc = crc ^ tmp ^ t[(b >> 4) & 0xf]
  }
  return crc
}

function msg(global: number, fields: Field[]): number[] {
  const out: number[] = [0x40, 0, 0, global & 0xff, global >> 8, fields.length]
  for (const [num, base] of fields) out.push(num, SIZE[base], base)
  out.push(0x00)
  for (const [, base, value] of fields) {
    const v = value < 0 ? value + 2 ** 32 : value
    for (let i = 0; i < SIZE[base]; i++) out.push(Math.floor(v / 2 ** (8 * i)) & 0xff)
  }
  return out
}

function fit(messages: number[][]): Buffer {
  const data = messages.flat()
  const header = [14, 0x20, 0, 0, data.length & 0xff, (data.length >> 8) & 0xff, 0, 0, 0x2e, 0x46, 0x49, 0x54]
  const h = [...header, ...[crc16(header) & 0xff, crc16(header) >> 8]]
  const body = [...h, ...data]
  const c = crc16(body)
  return Buffer.from([...body, c & 0xff, c >> 8])
}

const FIT_EPOCH = 631065600
const START = Date.UTC(2026, 0, 10, 8, 0, 0) / 1000 // unix seconds
const ft = (unix: number) => unix - FIT_EPOCH
const semi = (deg: number) => Math.round((deg * 2 ** 31) / 180)

const record = (i: number): number[] =>
  msg(20, [
    [253, U32, ft(START + i * 10)],
    [0, S32, semi(45 + i * 0.001)],
    [1, S32, semi(5 + i * 0.002)],
    [5, U32, i * 30 * 100],
    [3, U8, 140 + i],
    [4, U8, 80 + i],
    [2, U16, (100 + 500) * 5],
    [73, U32, 3000],
    [7, U16, 200 + i],
  ])

function activity(): Buffer {
  return fit([
    msg(0, [[0, ENUM, 4]]),
    record(0),
    record(1),
    record(2),
    record(3),
    msg(19, [
      [253, U32, ft(START + 20)],
      [2, U32, ft(START)],
      [7, U32, 20000],
      [8, U32, 20000],
      [9, U32, 6000],
      [15, U8, 141],
      [16, U8, 150],
      [17, U8, 81],
      [21, U16, 12],
    ]),
    msg(19, [
      [253, U32, ft(START + 40)],
      [2, U32, ft(START + 20)],
      [7, U32, 10000],
      [8, U32, 10000],
      [9, U32, 3000],
    ]),
    msg(18, [
      [253, U32, ft(START + 40)],
      [2, U32, ft(START)],
      [7, U32, 30000],
      [8, U32, 30000],
      [9, U32, 9000],
      [5, ENUM, 1],
      [11, U16, 321],
      [16, U8, 142],
      [17, U8, 155],
      [18, U8, 82],
      [22, U16, 25],
    ]),
    msg(34, [[253, U32, ft(START + 40)]]),
  ])
}

describe('parseFit', () => {
  it('maps session summary fields', async () => {
    const a = await parseFit(activity())
    expect(a.source).toBe('upload_fit')
    expect(a.sportType).toBe('run')
    expect(a.startedAt.toISOString()).toBe('2026-01-10T08:00:00.000Z')
    expect(a.durationS).toBe(30)
    expect(a.distanceM).toBe(90)
    expect(a.elevationGainM).toBe(25)
    expect(a.avgHrBpm).toBe(142)
    expect(a.maxHrBpm).toBe(155)
    expect(a.avgCadenceRpm).toBe(82)
    expect(a.caloriesKcal).toBe(321)
    expect(a.avgPaceSPerKm).toBe(333)
  })

  it('builds streams from records: lat/lon, hr, cadence, altitude, pace, power', async () => {
    const a = await parseFit(activity())
    const s = (t: string) => a.streams.find((x) => x.type === t)!.data
    expect(a.streams.map((x) => x.type)).toEqual(['latlng', 'altitude', 'heartrate', 'cadence', 'pace', 'power'])
    const ll = s('latlng')
    expect(ll).toHaveLength(4)
    expect(ll[0].t).toBe(0)
    expect(ll[2].t).toBe(20)
    const v = ll[2].v as number[]
    expect(v[0]).toBeCloseTo(45.002, 4)
    expect(v[1]).toBeCloseTo(5.004, 4)
    expect(s('heartrate').map((p) => p.v)).toEqual([140, 141, 142, 143])
    expect(s('cadence').map((p) => p.v)).toEqual([80, 81, 82, 83])
    expect(s('altitude')[0].v).toBeCloseTo(100, 1)
    expect(s('pace')[0].v).toBe(333) // 3 m/s
    expect(s('power').map((p) => p.v)).toEqual([200, 201, 202, 203])
  })

  it('extracts laps with offsets, pace and optional fields', async () => {
    const a = await parseFit(activity())
    const raw = a.rawData as { format: string; recordCount: number; sessionCount: number; laps: Array<Record<string, unknown>> }
    expect(raw.format).toBe('fit')
    expect(raw.recordCount).toBe(4)
    expect(raw.sessionCount).toBe(1)
    expect(raw.laps).toHaveLength(2)
    expect(raw.laps[0]).toMatchObject({
      lapIndex: 1, startTimeS: 0, durationS: 20, distanceM: 60, avgHrBpm: 141, maxHrBpm: 150,
      avgPaceSPerKm: 333, avgCadenceRpm: 81, elevationGainM: 12,
    })
    expect(raw.laps[1]).toMatchObject({ lapIndex: 2, startTimeS: 20, durationS: 10, distanceM: 30 })
    expect(raw.laps[1].avgHrBpm).toBeUndefined()
  })

  it('falls back to records when there is no session', async () => {
    const a = await parseFit(fit([msg(0, [[0, ENUM, 4]]), record(0), record(1), record(2)]))
    expect(a.startedAt.toISOString()).toBe('2026-01-10T08:00:00.000Z')
    expect(a.durationS).toBe(20)
    expect(a.distanceM).toBeUndefined()
    expect(a.avgHrBpm).toBe(141)
    expect(a.maxHrBpm).toBe(142)
    expect(a.sportType).toBe('run') // no session: default sport
    expect((a.rawData as { sessionCount: number }).sessionCount).toBe(0)
  })

  it('maps the session sport (cycling)', async () => {
    const a = await parseFit(
      fit([msg(0, [[0, ENUM, 4]]), record(0), msg(18, [[253, U32, ft(START)], [2, U32, ft(START)], [8, U32, 1000], [5, ENUM, 2]])])
    )
    expect(a.sportType).toBe('cycle')
  })

  it('rejects an empty buffer', async () => {
    await expect(parseFit(Buffer.alloc(0))).rejects.toBeTruthy()
  })

  it('rejects garbage bytes', async () => {
    await expect(parseFit(Buffer.from('this is not a fit file at all'))).rejects.toBeTruthy()
  })

  it('rejects a valid FIT with no activity data', async () => {
    await expect(parseFit(fit([msg(0, [[0, ENUM, 4]])]))).rejects.toThrow(/no recorded activity/)
  })

  it('works on a Buffer that is a view into a larger pool', async () => {
    const b = activity()
    const pool = Buffer.concat([Buffer.alloc(7, 1), b, Buffer.alloc(5, 2)])
    const a = await parseFit(pool.subarray(7, 7 + b.length))
    expect(a.distanceM).toBe(90)
  })
})
