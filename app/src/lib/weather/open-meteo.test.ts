import { describe, it, expect, vi } from 'vitest'
import fixture from './__fixtures__/open-meteo-paris.json'
import { createOpenMeteoProvider, parseOpenMeteo } from './open-meteo'
import { WeatherError } from './types'

const q = { lat: 48.86, lng: 2.35, from: '2026-05-14', to: '2026-05-15', tz: 'Europe/Paris' }
const now = () => new Date('2026-05-14T08:00:00Z')
const okFetch = () =>
  vi.fn(
    async () => new Response(JSON.stringify(fixture), { status: 200 })
  ) as unknown as typeof fetch

describe('parseOpenMeteo', () => {
  const days = parseOpenMeteo(fixture)

  it('parses daily values', () => {
    expect(days).toHaveLength(2)
    expect(days[0]).toMatchObject({
      date: '2026-05-14',
      precipMm: 0,
      precipProbPct: 5,
      weatherCode: 1,
    })
    expect(days[1]).toMatchObject({
      date: '2026-05-15',
      precipMm: 14,
      precipProbPct: 90,
      windKph: 45,
      weatherCode: 95,
    })
    expect(days[0].tminC).toBe(12)
    expect(days[0].tmaxC).toBe(18)
  })

  it('builds morning, midday and evening buckets from hourly data', () => {
    const d2 = days[1]
    expect(d2.slots.morning).toMatchObject({ precipMm: 0, weatherCode: 2 })
    // hours 16..19 of day 2 hold the storm
    expect(d2.slots.evening).toMatchObject({
      precipMm: 14,
      precipProbPct: 90,
      weatherCode: 95,
      windKph: 45,
    })
    expect(d2.slots.midday?.precipMm).toBe(0)
    expect(days[0].slots.morning?.tempC).toBeTypeOf('number')
  })

  it('leaves slots null without hourly data and rejects bodies without daily', () => {
    const noHourly = parseOpenMeteo({ daily: { time: ['2026-05-14'] } })
    expect(noHourly[0].slots).toEqual({ morning: null, midday: null, evening: null })
    expect(noHourly[0].precipMm).toBe(0)
    expect(() => parseOpenMeteo({})).toThrow(WeatherError)
  })
})

describe('createOpenMeteoProvider', () => {
  it('requests the right URL and parses the response', async () => {
    const fetchImpl = okFetch()
    const days = await createOpenMeteoProvider({ fetchImpl, now }).getDailyForecast(q)
    expect(days).toHaveLength(2)
    const url = new URL(
      (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    )
    expect(url.origin + url.pathname).toBe('https://api.open-meteo.com/v1/forecast')
    expect(url.searchParams.get('latitude')).toBe('48.86')
    expect(url.searchParams.get('timezone')).toBe('Europe/Paris')
    expect(url.searchParams.get('start_date')).toBe('2026-05-14')
    expect(url.searchParams.get('end_date')).toBe('2026-05-15')
    expect(url.searchParams.get('wind_speed_unit')).toBe('kmh')
    expect(url.searchParams.has('key') || url.searchParams.has('apikey')).toBe(false)
  })

  it('clips the range to the 16 day horizon and skips the call when fully beyond it', async () => {
    const fetchImpl = okFetch()
    const p = createOpenMeteoProvider({ fetchImpl, now })
    await p.getDailyForecast({ ...q, to: '2026-08-01' })
    const url = new URL(
      (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    )
    expect(url.searchParams.get('end_date')).toBe('2026-05-29')
    expect(await p.getDailyForecast({ ...q, from: '2026-06-10', to: '2026-06-16' })).toEqual([])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('throws typed errors', async () => {
    const http = createOpenMeteoProvider({
      fetchImpl: (async () => new Response('x', { status: 500 })) as typeof fetch,
      now,
    })
    await expect(http.getDailyForecast(q)).rejects.toMatchObject({ code: 'http', status: 500 })
    const net = createOpenMeteoProvider({
      fetchImpl: (async () => {
        throw new Error('down')
      }) as typeof fetch,
      now,
    })
    await expect(net.getDailyForecast(q)).rejects.toMatchObject({ code: 'network' })
    const bad = createOpenMeteoProvider({
      fetchImpl: (async () => new Response('not json')) as typeof fetch,
      now,
    })
    await expect(bad.getDailyForecast(q)).rejects.toMatchObject({ code: 'invalid_response' })
  })

  it('times out', async () => {
    const hang = ((_u: string, init: RequestInit) =>
      new Promise((_r, rej) =>
        init.signal?.addEventListener('abort', () => rej(new Error('aborted')))
      )) as unknown as typeof fetch
    const p = createOpenMeteoProvider({ fetchImpl: hang, timeoutMs: 20, now })
    await expect(p.getDailyForecast(q)).rejects.toMatchObject({ code: 'timeout' })
  })
})
