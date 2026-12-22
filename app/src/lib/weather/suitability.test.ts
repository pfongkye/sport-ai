import { describe, it, expect } from 'vitest'
import { daySuitability, slotSuitability } from './suitability'
import type { DayForecast, SlotForecast } from './types'

const slot = (o: Partial<SlotForecast> = {}): SlotForecast => ({
  tempC: 15,
  precipMm: 0,
  precipProbPct: 10,
  windKph: 12,
  weatherCode: 1,
  ...o,
})
const day = (o: Partial<DayForecast> = {}, s: Partial<DayForecast['slots']> = {}): DayForecast => ({
  date: '2026-05-14',
  tminC: 8,
  tmaxC: 19,
  precipMm: 0,
  precipProbPct: 10,
  windKph: 15,
  weatherCode: 1,
  slots: { morning: slot(), midday: slot(), evening: slot(), ...s },
  ...o,
})
const codes = (r: { reasons: { code: string }[] }) => r.reasons.map((x) => x.code)

describe('daySuitability', () => {
  it('good day is runnable', () => {
    expect(daySuitability(day())).toEqual({ known: true, runnable: true, reasons: [] })
  })
  it('heavy rain', () => {
    const r = daySuitability(day({ precipMm: 12 }))
    expect(r.runnable).toBe(false)
    expect(codes(r)).toEqual(['heavy_rain'])
    expect(codes(daySuitability(day({ precipMm: 3, precipProbPct: 80 })))).toEqual(['heavy_rain'])
    expect(daySuitability(day({ precipMm: 3, precipProbPct: 30 })).runnable).toBe(true)
  })
  it('thunder, heat, wind, ice', () => {
    expect(codes(daySuitability(day({ weatherCode: 96 })))).toEqual(['thunder'])
    expect(codes(daySuitability(day({ tmaxC: 34 })))).toEqual(['heat'])
    expect(codes(daySuitability(day({ windKph: 55 })))).toEqual(['wind'])
    expect(codes(daySuitability(day({ weatherCode: 71 })))).toEqual(['ice'])
    expect(codes(daySuitability(day({ tminC: -3, precipMm: 1 })))).toEqual(['ice'])
    expect(daySuitability(day({ tminC: -3 })).runnable).toBe(true)
  })
  it('lists several reasons', () => {
    expect(codes(daySuitability(day({ tmaxC: 35, windKph: 50 })))).toEqual(['heat', 'wind'])
  })
  it('null weather is unknown, not a veto', () => {
    expect(daySuitability(null)).toEqual({ known: false, runnable: true, reasons: [] })
    expect(daySuitability(undefined).known).toBe(false)
  })
})

describe('slotSuitability', () => {
  it('flags a stormy evening but not the morning', () => {
    const d = day(
      {},
      { evening: slot({ precipMm: 5, precipProbPct: 90, weatherCode: 95, windKph: 45 }) }
    )
    expect(slotSuitability(d, 'morning').runnable).toBe(true)
    const e = slotSuitability(d, 'evening')
    expect(e.runnable).toBe(false)
    expect(codes(e)).toEqual(['heavy_rain', 'thunder', 'wind'])
  })
  it('heat threshold is lower for a slot', () => {
    expect(codes(slotSuitability(day({}, { midday: slot({ tempC: 31 }) }), 'midday'))).toEqual([
      'heat',
    ])
  })
  it('missing slot or day is unknown', () => {
    expect(slotSuitability(day({}, { morning: null }), 'morning').known).toBe(false)
    expect(slotSuitability(null, 'evening')).toEqual({ known: false, runnable: true, reasons: [] })
  })
})
