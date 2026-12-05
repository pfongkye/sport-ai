import { describe, expect, it, vi } from 'vitest'
import { chartPlayhead, createPlayheadStore } from './chart-playhead'

const data = [
  { t: 100, v: 120 },
  { t: 110, v: 130 },
  { t: 120, v: 150 },
]

describe('chartPlayhead', () => {
  it('snaps the cursor to the nearest datum and interpolates the value', () => {
    expect(chartPlayhead(data, 104)).toEqual({ t: 100, v: 124 })
    expect(chartPlayhead(data, 106)).toEqual({ t: 110, v: 126 })
    expect(chartPlayhead(data, 110)).toEqual({ t: 110, v: 130 })
  })

  it('clamps at the ends of the stream within the gap tolerance', () => {
    expect(chartPlayhead(data, 95)).toEqual({ t: 100, v: 120 })
    expect(chartPlayhead(data, 125)).toEqual({ t: 120, v: 150 })
  })

  it('returns null for no playhead, empty data, NaN, or a far gap', () => {
    expect(chartPlayhead(data, null)).toBeNull()
    expect(chartPlayhead([], 100)).toBeNull()
    expect(chartPlayhead(data, NaN)).toBeNull()
    expect(chartPlayhead(data, 1000)).toBeNull()
  })

  it('handles a single datum', () => {
    expect(chartPlayhead([{ t: 5, v: 1 }], 5)).toEqual({ t: 5, v: 1 })
  })
})

describe('createPlayheadStore', () => {
  it('notifies subscribers only on change and supports unsubscribe', () => {
    const store = createPlayheadStore()
    const fn = vi.fn()
    const off = store.subscribe(fn)
    expect(store.get()).toBeNull()
    store.set(3)
    store.set(3)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(store.get()).toBe(3)
    off()
    store.set(4)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
