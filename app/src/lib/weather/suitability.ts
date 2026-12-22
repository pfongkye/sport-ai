import type { DayForecast, DaySlot, SlotForecast } from './types'

export type UnsuitableReason = 'heavy_rain' | 'thunder' | 'heat' | 'wind' | 'ice'

export interface Suitability {
  /** False when the weather is unknown. Then `runnable` is true by default: no data is not a veto. */
  known: boolean
  runnable: boolean
  reasons: { code: UnsuitableReason; detail: string }[]
}

export const THRESHOLDS = {
  /** Precipitation that makes a slot / a day a wash-out, mm. */
  slotHeavyRainMm: 4,
  dayHeavyRainMm: 10,
  /** Rain that is likely and not trivial, mm and probability %. */
  likelyRainMm: 2,
  likelyRainProbPct: 70,
  slotHeatC: 30,
  dayHeatC: 32,
  windKph: 40,
} as const

const THUNDER_CODES = new Set([95, 96, 99])
/** WMO codes for freezing drizzle/rain, snow, snow showers and snow grains. */
const WINTRY_CODES = new Set([56, 57, 66, 67, 71, 73, 75, 77, 85, 86])

type Input = Pick<SlotForecast, 'precipMm' | 'precipProbPct' | 'windKph' | 'weatherCode'> & {
  /** Hottest relevant temperature. */
  hotC: number | null
  /** Coldest relevant temperature. */
  coldC: number | null
  heavyRainMm: number
  heatC: number
}

function judge(i: Input): Suitability {
  const reasons: Suitability['reasons'] = []
  const T = THRESHOLDS
  if (
    i.precipMm >= i.heavyRainMm ||
    (i.precipMm >= T.likelyRainMm && (i.precipProbPct ?? 0) >= T.likelyRainProbPct)
  ) {
    reasons.push({ code: 'heavy_rain', detail: `${i.precipMm} mm rain expected` })
  }
  if (i.weatherCode !== null && THUNDER_CODES.has(i.weatherCode)) {
    reasons.push({ code: 'thunder', detail: 'thunderstorm forecast' })
  }
  if (i.hotC !== null && i.hotC >= i.heatC) {
    reasons.push({ code: 'heat', detail: `up to ${i.hotC} °C` })
  }
  if (i.windKph !== null && i.windKph >= T.windKph) {
    reasons.push({ code: 'wind', detail: `wind up to ${i.windKph} km/h` })
  }
  const wintry = i.weatherCode !== null && WINTRY_CODES.has(i.weatherCode)
  if (wintry || (i.coldC !== null && i.coldC <= 0 && i.precipMm > 0)) {
    reasons.push({ code: 'ice', detail: 'snow or ice risk' })
  }
  return { known: true, runnable: reasons.length === 0, reasons }
}

const UNKNOWN: Suitability = { known: false, runnable: true, reasons: [] }

/** Is the whole day fit for an outdoor session? `null` forecast means unknown, never a veto. */
export function daySuitability(day: DayForecast | null | undefined): Suitability {
  if (!day) return UNKNOWN
  return judge({
    precipMm: day.precipMm,
    precipProbPct: day.precipProbPct,
    windKph: day.windKph,
    weatherCode: day.weatherCode,
    hotC: day.tmaxC,
    coldC: day.tminC,
    heavyRainMm: THRESHOLDS.dayHeavyRainMm,
    heatC: THRESHOLDS.dayHeatC,
  })
}

/** Is one part of the day (morning, midday, evening) fit for an outdoor session? */
export function slotSuitability(day: DayForecast | null | undefined, slot: DaySlot): Suitability {
  const s = day?.slots[slot]
  if (!s) return UNKNOWN
  return judge({
    precipMm: s.precipMm,
    precipProbPct: s.precipProbPct,
    windKph: s.windKph,
    weatherCode: s.weatherCode,
    hotC: s.tempC,
    coldC: s.tempC,
    heavyRainMm: THRESHOLDS.slotHeavyRainMm,
    heatC: THRESHOLDS.slotHeatC,
  })
}
