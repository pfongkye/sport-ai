import { describe, it, expect, vi, beforeEach } from 'vitest'
import fixture from './__fixtures__/open-meteo-paris.json'
import { parseOpenMeteo } from './open-meteo'
import {
  clearWeatherCache,
  getWeatherForecast,
  getWeatherLocation,
  WeatherError,
  type WeatherProvider,
} from './index'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'

const q = { lat: 48.8566, lng: 2.3522, from: '2026-05-14', to: '2026-05-15', tz: 'Europe/Paris' }
const days = parseOpenMeteo(fixture)
const provider = (fn: () => Promise<typeof days>): WeatherProvider & { calls: number } => {
  const p = { name: 't', calls: 0, getDailyForecast: async () => (p.calls++, fn()) }
  return p
}

beforeEach(() => clearWeatherCache())

describe('getWeatherForecast', () => {
  it('returns days and caches per rounded location and range', async () => {
    const p = provider(async () => days)
    expect(await getWeatherForecast(q, { provider: p })).toEqual(days)
    await getWeatherForecast({ ...q, lat: 48.8571 }, { provider: p })
    expect(p.calls).toBe(1)
    await getWeatherForecast({ ...q, to: '2026-05-16' }, { provider: p })
    expect(p.calls).toBe(2)
  })

  it('cache expires after 30 minutes', async () => {
    const p = provider(async () => days)
    await getWeatherForecast(q, { provider: p, now: () => 0 })
    await getWeatherForecast(q, { provider: p, now: () => 29 * 60_000 })
    expect(p.calls).toBe(1)
    await getWeatherForecast(q, { provider: p, now: () => 31 * 60_000 })
    expect(p.calls).toBe(2)
  })

  it('returns null instead of throwing, and does not cache failures', async () => {
    const bad = provider(async () => {
      throw new WeatherError('timeout', 'slow')
    })
    expect(await getWeatherForecast(q, { provider: bad })).toBeNull()
    expect(await getWeatherForecast(q, { provider: bad })).toBeNull()
    expect(bad.calls).toBe(2)
    expect(await getWeatherForecast(q, { provider: provider(async () => []) })).toBeNull()
  })

  it('never calls the real network when a provider is injected', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    await getWeatherForecast(q, { provider: provider(async () => days) })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('getWeatherLocation', () => {
  it('uses the profile home location', async () => {
    const f = makeFakeSupabase({
      tables: { profiles: [{ id: 'u1', home_lat: 48.8, home_lng: 2.3, home_label: 'Paris' }] },
    })
    expect(await getWeatherLocation(f.client as never, 'u1')).toEqual({
      lat: 48.8,
      lng: 2.3,
      label: 'Paris',
      source: 'home',
    })
  })

  it('falls back to the last activity start (lat-first points)', async () => {
    const f = makeFakeSupabase({
      tables: {
        profiles: [{ id: 'u1', home_lat: null, home_lng: null, home_label: null }],
        activities: [{ id: 'a1', user_id: 'u1', started_at: '2026-05-01T07:00:00Z' }],
        activity_streams: [
          {
            activity_id: 'a1',
            user_id: 'u1',
            stream_type: 'latlng',
            data: [{ t: 0, v: [45.76, 4.83] }],
          },
        ],
      },
    })
    expect(await getWeatherLocation(f.client as never, 'u1')).toEqual({
      lat: 45.76,
      lng: 4.83,
      label: null,
      source: 'lastActivity',
    })
  })

  it('returns null when nothing is known', async () => {
    const f = makeFakeSupabase({
      tables: { profiles: [{ id: 'u1', home_lat: null, home_lng: null }] },
    })
    expect(await getWeatherLocation(f.client as never, 'u1')).toBeNull()
  })
})
