import { addDays } from '@/lib/plan/dates'
import {
  FORECAST_HORIZON_DAYS,
  SLOT_HOURS,
  WeatherError,
  type DayForecast,
  type DaySlot,
  type ForecastQuery,
  type SlotForecast,
  type WeatherProvider,
} from './types'

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast'
const DEFAULT_TIMEOUT_MS = 6000

const DAILY = [
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'precipitation_probability_max',
  'wind_speed_10m_max',
  'weather_code',
]
const HOURLY = [
  'temperature_2m',
  'precipitation',
  'precipitation_probability',
  'wind_speed_10m',
  'weather_code',
]

type NumArr = (number | null)[]
interface OpenMeteoResponse {
  daily?: {
    time?: string[]
    temperature_2m_max?: NumArr
    temperature_2m_min?: NumArr
    precipitation_sum?: NumArr
    precipitation_probability_max?: NumArr
    wind_speed_10m_max?: NumArr
    weather_code?: NumArr
  }
  hourly?: {
    time?: string[]
    temperature_2m?: NumArr
    precipitation?: NumArr
    precipitation_probability?: NumArr
    wind_speed_10m?: NumArr
    weather_code?: NumArr
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const max = (v: number[]): number | null => (v.length ? Math.max(...v) : null)
const nonNull = (v: (number | null | undefined)[]): number[] =>
  v.filter((x): x is number => typeof x === 'number')

/** Pure: turn an Open-Meteo JSON body into day forecasts with morning/midday/evening buckets. */
export function parseOpenMeteo(json: unknown): DayForecast[] {
  const body = json as OpenMeteoResponse | null
  const d = body?.daily
  if (!d || !Array.isArray(d.time)) {
    throw new WeatherError('invalid_response', 'Open-Meteo response has no daily data')
  }

  // Group hourly rows by local date and hour ("2026-05-14T07:00").
  const byDate = new Map<string, { hour: number; i: number }[]>()
  const h = body?.hourly
  if (h && Array.isArray(h.time)) {
    h.time.forEach((t, i) => {
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})/.exec(t)
      if (!m) return
      const rows = byDate.get(m[1]) ?? []
      rows.push({ hour: Number(m[2]), i })
      byDate.set(m[1], rows)
    })
  }

  return d.time.map((date, i): DayForecast => {
    const rows = byDate.get(date) ?? []
    const slots = {} as Record<DaySlot, SlotForecast | null>
    for (const slot of Object.keys(SLOT_HOURS) as DaySlot[]) {
      const [from, to] = SLOT_HOURS[slot]
      const idx = rows.filter((r) => r.hour >= from && r.hour < to).map((r) => r.i)
      if (!idx.length || !h) {
        slots[slot] = null
        continue
      }
      const pick = (arr?: NumArr) => nonNull(idx.map((j) => arr?.[j]))
      const temps = pick(h.temperature_2m)
      const probs = pick(h.precipitation_probability)
      slots[slot] = {
        tempC: temps.length ? +(temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(1) : null,
        precipMm: +pick(h.precipitation)
          .reduce((a, b) => a + b, 0)
          .toFixed(1),
        precipProbPct: max(probs),
        windKph: max(pick(h.wind_speed_10m)),
        weatherCode: max(pick(h.weather_code)),
      }
    }
    return {
      date,
      tminC: num(d.temperature_2m_min?.[i]),
      tmaxC: num(d.temperature_2m_max?.[i]),
      precipMm: num(d.precipitation_sum?.[i]) ?? 0,
      precipProbPct: num(d.precipitation_probability_max?.[i]),
      windKph: num(d.wind_speed_10m_max?.[i]),
      weatherCode: num(d.weather_code?.[i]),
      slots,
    }
  })
}

export interface OpenMeteoOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  /** Clock override for the horizon clip (tests). */
  now?: () => Date
}

/** Open-Meteo forecast client (no API key, indicative only). */
export function createOpenMeteoProvider(opts: OpenMeteoOptions = {}): WeatherProvider {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  return {
    name: 'open-meteo',
    async getDailyForecast(q: ForecastQuery): Promise<DayForecast[]> {
      const today = (opts.now?.() ?? new Date()).toISOString().slice(0, 10)
      const horizon = addDays(today, FORECAST_HORIZON_DAYS)
      const from = q.from < today ? today : q.from
      const to = q.to > horizon ? horizon : q.to
      if (from > to) return []

      const url = new URL(ENDPOINT)
      url.searchParams.set('latitude', String(q.lat))
      url.searchParams.set('longitude', String(q.lng))
      url.searchParams.set('daily', DAILY.join(','))
      url.searchParams.set('hourly', HOURLY.join(','))
      url.searchParams.set('timezone', q.tz || 'UTC')
      url.searchParams.set('wind_speed_unit', 'kmh')
      url.searchParams.set('start_date', from)
      url.searchParams.set('end_date', to)

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      let res: Response
      try {
        res = await (opts.fetchImpl ?? fetch)(url.toString(), { signal: controller.signal })
      } catch (err) {
        if (controller.signal.aborted)
          throw new WeatherError('timeout', `Open-Meteo timed out after ${timeoutMs} ms`)
        throw new WeatherError('network', err instanceof Error ? err.message : 'network error')
      } finally {
        clearTimeout(timer)
      }
      if (!res.ok) throw new WeatherError('http', `Open-Meteo HTTP ${res.status}`, res.status)
      let json: unknown
      try {
        json = await res.json()
      } catch {
        throw new WeatherError('invalid_response', 'Open-Meteo returned invalid JSON')
      }
      return parseOpenMeteo(json)
    },
  }
}
