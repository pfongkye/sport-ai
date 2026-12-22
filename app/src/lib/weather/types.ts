/** Coarse part of the day, in the athlete's local time (hourly data is requested in that zone). */
export type DaySlot = 'morning' | 'midday' | 'evening'

/** Hours (local, inclusive start, exclusive end) that make up each slot. */
export const SLOT_HOURS: Record<DaySlot, [number, number]> = {
  morning: [6, 11],
  midday: [11, 16],
  evening: [16, 21],
}

export interface SlotForecast {
  tempC: number | null
  precipMm: number
  /** Highest hourly precipitation probability in the slot, 0..100, null when not provided. */
  precipProbPct: number | null
  windKph: number | null
  /** WMO weather code, the most severe one in the slot. */
  weatherCode: number | null
}

export interface DayForecast {
  /** Local calendar day, YYYY-MM-DD. */
  date: string
  tminC: number | null
  tmaxC: number | null
  precipMm: number
  precipProbPct: number | null
  /** Daily maximum wind speed, km/h. */
  windKph: number | null
  weatherCode: number | null
  slots: Record<DaySlot, SlotForecast | null>
}

export interface ForecastQuery {
  lat: number
  lng: number
  /** First day, YYYY-MM-DD. */
  from: string
  /** Last day, YYYY-MM-DD (inclusive). */
  to: string
  /** IANA time zone the days and slots are expressed in. */
  tz: string
}

export interface WeatherProvider {
  readonly name: string
  /** Forecast days for the range, clipped to the provider horizon. Throws `WeatherError` on failure. */
  getDailyForecast(query: ForecastQuery): Promise<DayForecast[]>
}

export type WeatherErrorCode = 'timeout' | 'http' | 'network' | 'invalid_response'

export class WeatherError extends Error {
  constructor(
    readonly code: WeatherErrorCode,
    message: string,
    readonly status?: number
  ) {
    super(message)
    this.name = 'WeatherError'
  }
}

/** Furthest day ahead (counting today as 0) the forecast covers. */
export const FORECAST_HORIZON_DAYS = 15
