import { log } from '@/lib/log'
import { createOpenMeteoProvider } from './open-meteo'
import type { DayForecast, ForecastQuery, WeatherProvider } from './types'
import { WeatherError } from './types'

export * from './types'
export { getWeatherLocation, type WeatherLocation } from './location'
export {
  daySuitability,
  slotSuitability,
  type Suitability,
  type UnsuitableReason,
} from './suitability'

const CACHE_TTL_MS = 30 * 60 * 1000
const CACHE_MAX_ENTRIES = 200

const cache = new Map<string, { at: number; days: DayForecast[] }>()
let provider: WeatherProvider | null = null

export function getWeatherProvider(): WeatherProvider {
  return (provider ??= createOpenMeteoProvider())
}

/** Swap the provider (tests) or reset to the default with `null`. */
export function setWeatherProvider(p: WeatherProvider | null): void {
  provider = p
  cache.clear()
}

const keyOf = (q: ForecastQuery) =>
  `${q.lat.toFixed(2)},${q.lng.toFixed(2)}|${q.from}|${q.to}|${q.tz}`

/**
 * Forecast for the range, or null when it is unavailable for ANY reason (timeout, HTTP error,
 * bad body, nothing in range). Never throws, so a replan can always go ahead without weather.
 * Results are cached in memory for 30 minutes per rounded location and range.
 */
export async function getWeatherForecast(
  q: ForecastQuery,
  opts: { provider?: WeatherProvider; now?: () => number } = {}
): Promise<DayForecast[] | null> {
  const now = opts.now?.() ?? Date.now()
  const key = keyOf(q)
  const hit = cache.get(key)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.days

  try {
    const days = await (opts.provider ?? getWeatherProvider()).getDailyForecast(q)
    if (!days.length) return null
    if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value as string)
    cache.set(key, { at: now, days })
    return days
  } catch (err) {
    log('WARNING', 'weather_unavailable', 'Weather forecast unavailable', {
      code: err instanceof WeatherError ? err.code : 'unknown',
      status: err instanceof WeatherError ? (err.status ?? null) : null,
    })
    return null
  }
}

/** Test helper. */
export function clearWeatherCache(): void {
  cache.clear()
}
