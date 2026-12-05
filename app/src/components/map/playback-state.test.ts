import { describe, expect, it } from 'vitest'
import {
  INITIAL_PLAYBACK,
  MAX_FRAME_DT_MS,
  PLAYBACK_SPEEDS,
  adaptiveSpeeds,
  MAX_DEFAULT_REPLAY_SECONDS,
  advance,
  createFrameBudget,
  evaluateFrames,
  pause,
  play,
  replayLength,
  restart,
  seek,
  shouldUpdateTrail,
  withSpeed,
} from './playback-state'

const playing = { time: 0, playing: true, speed: 1 }

describe('advance', () => {
  it('moves by real elapsed time scaled by speed', () => {
    expect(advance(playing, 100, 1000).time).toBeCloseTo(0.1, 9)
    expect(advance({ ...playing, speed: 10 }, 100, 1000).time).toBeCloseTo(1, 9)
    expect(advance({ ...playing, speed: 60 }, 100, 1000).time).toBeCloseTo(6, 9)
  })
  it('does nothing while paused', () => {
    const paused = { ...playing, playing: false }
    expect(advance(paused, 100, 1000)).toBe(paused)
  })
  it('caps a huge frame delta (throttled tab) so there is no jump', () => {
    expect(advance(playing, 60_000, 1000).time).toBeCloseTo(MAX_FRAME_DT_MS / 1000, 9)
  })
  it('ignores negative and NaN deltas', () => {
    expect(advance(playing, -50, 1000).time).toBe(0)
    expect(advance(playing, NaN, 1000).time).toBe(0)
  })
  it('clamps at duration and stops', () => {
    const end = advance({ time: 9.95, playing: true, speed: 1 }, 100, 10)
    expect(end).toEqual({ time: 10, playing: false, speed: 1 })
  })
})

describe('transitions', () => {
  it('never starts playing on its own', () => {
    expect(INITIAL_PLAYBACK.playing).toBe(false)
    expect(INITIAL_PLAYBACK.time).toBe(0)
  })
  it('play starts, restarts from the end, and refuses zero duration', () => {
    expect(play(INITIAL_PLAYBACK, 10).playing).toBe(true)
    expect(play({ time: 10, playing: false, speed: 1 }, 10)).toMatchObject({ time: 0, playing: true })
    expect(play({ time: 4, playing: false, speed: 1 }, 10).time).toBe(4)
    expect(play(INITIAL_PLAYBACK, 0).playing).toBe(false)
  })
  it('pause stops', () => {
    expect(pause(playing).playing).toBe(false)
  })
  it('seek clamps and ends playback at the end', () => {
    expect(seek(playing, -5, 10).time).toBe(0)
    expect(seek(playing, 99, 10)).toMatchObject({ time: 10, playing: false })
    expect(seek(playing, 4, 10)).toMatchObject({ time: 4, playing: true })
    expect(seek(playing, NaN, 10).time).toBe(0)
  })
  it('restart goes to 0 paused and keeps the speed', () => {
    expect(restart({ time: 7, playing: true, speed: 10 })).toEqual({ time: 0, playing: false, speed: 10 })
  })
  it('withSpeed rejects invalid speeds', () => {
    expect(withSpeed(playing, 60).speed).toBe(60)
    expect(withSpeed(playing, 0).speed).toBe(1)
    expect(withSpeed(playing, NaN).speed).toBe(1)
  })
})

describe('shouldUpdateTrail (10 Hz throttle)', () => {
  it('updates first, then at most every 100 ms', () => {
    expect(shouldUpdateTrail(5, null)).toBe(true)
    expect(shouldUpdateTrail(150, 100)).toBe(false)
    expect(shouldUpdateTrail(200, 100)).toBe(true)
  })
  it('limits a 60 fps loop to about 10 updates per second', () => {
    let last: number | null = null
    let updates = 0
    for (let now = 0; now < 1000; now += 1000 / 60) {
      if (shouldUpdateTrail(now, last)) {
        last = now
        updates++
      }
    }
    expect(updates).toBeGreaterThanOrEqual(9)
    expect(updates).toBeLessThanOrEqual(11)
  })
})

describe('frame budget', () => {
  const frames = (n: number, ms: number) => Array.from({ length: n }, () => ms)
  it('needs a full 30-frame window before judging', () => {
    expect(evaluateFrames(frames(29, 200))).toBe(false)
    expect(evaluateFrames(frames(30, 200))).toBe(true)
  })
  it('triggers when the median interval is above 50 ms, not at 50', () => {
    expect(evaluateFrames(frames(30, 50))).toBe(false)
    expect(evaluateFrames(frames(30, 51))).toBe(true)
    expect(evaluateFrames(frames(30, 16.7))).toBe(false)
  })
  it('uses the median: a few hitches do not trigger, many slow frames do', () => {
    expect(evaluateFrames([...frames(25, 16), ...frames(5, 400)])).toBe(false)
    expect(evaluateFrames([...frames(14, 16), ...frames(16, 80)])).toBe(true)
  })
  it('looks only at the last 30 frames', () => {
    expect(evaluateFrames([...frames(30, 200), ...frames(30, 16)])).toBe(false)
  })
  it('createFrameBudget degrades on sustained slow frames and stays latched', () => {
    const b = createFrameBudget()
    let now = 0
    for (let i = 0; i < 40; i++) {
      now += 16
      b.record(now)
    }
    expect(b.degraded).toBe(false)
    for (let i = 0; i < 31; i++) {
      now += 90
      b.record(now)
    }
    expect(b.degraded).toBe(true)
    for (let i = 0; i < 60; i++) {
      now += 16
      b.record(now)
    }
    expect(b.degraded).toBe(true)
  })
  it('does not degrade at a steady 60 fps', () => {
    const b = createFrameBudget()
    for (let i = 0; i < 200; i++) b.record(i * (1000 / 60))
    expect(b.degraded).toBe(false)
  })
})

describe('adaptiveSpeeds', () => {
  const table = (min: number) => adaptiveSpeeds(min * 60).speeds
  it('scales with run length (default replay about 25 s, slow 60 s, fast 10 s)', () => {
    expect(table(10)).toEqual([10, 30, 60])
    expect(table(30)).toEqual([30, 100, 200])
    expect(table(60)).toEqual([60, 150, 300])
    expect(table(180)).toEqual([200, 500, 1000])
    expect(table(360)).toEqual([300, 1000, 2000])
    expect(adaptiveSpeeds(2950).speeds).toEqual([60, 150, 300])
  })
  it('selects the middle chip by default', () => {
    expect(adaptiveSpeeds(2950).defaultSpeed).toBe(150)
    expect(adaptiveSpeeds(600).defaultSpeed).toBe(30)
  })
  it('rounds the default up, never down', () => {
    // 10800 / 25 = 432 -> 500x (21.6 s), not 300x (36 s)
    expect(adaptiveSpeeds(10800).defaultSpeed).toBe(500)
  })
  it('keeps the default replay under 30 s for any run from 1 min to 6 h, with distinct ascending chips', () => {
    for (let d = 60; d <= 6 * 3600; d += 37) {
      const { speeds, defaultSpeed } = adaptiveSpeeds(d)
      expect(d / defaultSpeed).toBeLessThanOrEqual(MAX_DEFAULT_REPLAY_SECONDS)
      expect(defaultSpeed).toBe(speeds[1])
      expect(speeds[0]).toBeLessThan(speeds[1])
      expect(speeds[1]).toBeLessThan(speeds[2])
    }
  })
  it('clamps to 1x and keeps chips distinct for very short runs', () => {
    expect(adaptiveSpeeds(10).speeds).toEqual([1, 2, 5])
    expect(adaptiveSpeeds(1).speeds).toEqual([1, 2, 5])
  })
  it('clamps to 2000x and shifts neighbours so chips stay distinct for extreme runs', () => {
    expect(adaptiveSpeeds(100 * 3600).speeds).toEqual([1000, 1500, 2000])
  })
  it('always returns three distinct ascending values within 1..2000', () => {
    for (const d of [1, 5, 30, 90, 300, 900, 2950, 7200, 20000, 86400, 1e7]) {
      const [a, b, c] = adaptiveSpeeds(d).speeds
      expect(a).toBeLessThan(b)
      expect(b).toBeLessThan(c)
      expect(a).toBeGreaterThanOrEqual(1)
      expect(c).toBeLessThanOrEqual(2000)
    }
  })
  it('falls back to the fixed speeds for 0, negative or non-finite durations', () => {
    for (const d of [0, -5, NaN, Infinity]) {
      const r = adaptiveSpeeds(d)
      expect(r.speeds).toEqual([...PLAYBACK_SPEEDS])
      expect(r.defaultSpeed).toBe(10)
    }
  })
})

describe('replayLength', () => {
  it('rounds to seconds under 2 min and to minutes above', () => {
    expect(replayLength(2950, 300)).toEqual({ unit: 's', value: 10 })
    expect(replayLength(2950, 150)).toEqual({ unit: 's', value: 20 })
    expect(replayLength(2950, 30)).toEqual({ unit: 's', value: 98 })
    expect(replayLength(2950, 10)).toEqual({ unit: 'min', value: 5 })
  })
  it('never reports 0 s and handles bad input', () => {
    expect(replayLength(0.1, 200)).toEqual({ unit: 's', value: 1 })
    expect(replayLength(NaN, 10)).toEqual({ unit: 's', value: 1 })
    expect(replayLength(100, 0)).toEqual({ unit: 's', value: 1 })
  })
})
