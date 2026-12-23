import { describe, it, expect } from 'vitest'
import { buildCoachTools as buildCoachToolsBase } from './index'
import { ALL_FEATURES, NO_FEATURES, type EnabledFeatures } from '@/lib/features/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'

/**
 * Wiring guard: buildCoachTools must expose all expected typed tools, each with
 * a matching Mastra tool `id`. This is a cheap canary for the AI SDK / Mastra
 * upgrade — if the `createTool` API changes shape, this breaks immediately
 * instead of silently dropping a tool the coach relies on.
 */

/** Every optional module on, as before the feature toggle. Toggle cases call buildCoachToolsBase directly. */
const buildCoachTools = (...a: Parameters<typeof buildCoachToolsBase>) => {
  const args = [...a] as typeof a
  args[9] = ALL_FEATURES
  return buildCoachToolsBase(...args)
}

const stubSupabase = {} as unknown as SupabaseClient<Database>
const stubAdmin = {} as unknown as SupabaseClient<Database>

const EXPECTED_TOOLS = [
  'getRecentActivities',
  'getTrainingLoad',
  'getBestSplits',
  'getPlannedSessions',
  'getUserProfile',
  'updateSessionStatus',
  'addActivity',
  'listStravaActivities',
  'importFromStrava',
  'suggestRoute',
  'generatePlan',
  'adjustUpcomingSessions',
  'askNutritionist',
  'askRunAnalyst',
  'askHabitsAgent',
] as const

describe('buildCoachTools', () => {
  it('returns exactly the expected set of tools', () => {
    const tools = buildCoachTools(stubSupabase, 'user-1', stubAdmin)
    expect(Object.keys(tools).sort()).toEqual([...EXPECTED_TOOLS].sort())
  })

  it('each tool carries the matching Mastra id and an execute fn', () => {
    const tools = buildCoachTools(stubSupabase, 'user-1', stubAdmin) as Record<
      string,
      { id?: string; execute?: unknown }
    >
    for (const name of EXPECTED_TOOLS) {
      expect(tools[name], `missing tool ${name}`).toBeTruthy()
      expect(tools[name].id).toBe(name)
      expect(typeof tools[name].execute).toBe('function')
    }
  })

  it('still builds the Strava tools when no admin client is provided', () => {
    // Without admin, the Strava tools exist but will report "not available" at
    // run time — the wiring itself must not depend on admin being present.
    const tools = buildCoachTools(stubSupabase, 'user-1')
    expect(Object.keys(tools).sort()).toEqual([...EXPECTED_TOOLS].sort())
  })

  it('getBestSplits accepts a non-UUID activityId without rejecting the call (regression)', () => {
    // The model sometimes sends activityId:"latest" for "my most recent run".
    // A strict z.string().uuid() schema made AI SDK reject the whole tool call
    // (AI_InvalidToolArgumentsError) → the turn ended with empty text → the
    // "No response. Try again." bug. The schema must now accept any string.
    const tools = buildCoachTools(stubSupabase, 'user-1') as Record<
      string,
      { inputSchema?: { safeParse?: (v: unknown) => { success: boolean } } }
    >
    const schema = tools.getBestSplits.inputSchema
    expect(schema?.safeParse).toBeTypeOf('function')
    expect(schema!.safeParse!({ limit: 1, activityId: 'latest' }).success).toBe(true)
    expect(schema!.safeParse!({ limit: 1 }).success).toBe(true)
    expect(schema!.safeParse!({ date: '2026-10-06' }).success).toBe(true)
    expect(schema!.safeParse!({}).success).toBe(true)
    // The EXACT prod args that failed: date query with no activityId. Must pass
    // and the omitted activityId must default to null (not be "Required").
    const r = schema!.safeParse!({ limit: 1, date: '2026-10-10' }) as {
      success: boolean
      data?: { activityId: unknown }
    }
    expect(r.success).toBe(true)
    expect(r.data?.activityId).toBeNull()
    expect(schema!.safeParse!({ limit: 1, activityId: null, date: null }).success).toBe(true)
    expect(
      schema!.safeParse!({ limit: 1, activityId: '550e8400-e29b-41d4-a716-446655440000' }).success
    ).toBe(true)
  })

  it('suggestRoute schema safeParses the all-omitted model payload to all-null (gotcha #36)', () => {
    // Under strict function-calling an .optional() field is still "Required";
    // these fields must be .nullable().default(null) so omitting them → null,
    // never a validation failure that silently kills the turn.
    const tools = buildCoachTools(stubSupabase, 'user-1') as Record<
      string,
      { inputSchema?: { safeParse?: (v: unknown) => { success: boolean; data?: unknown } } }
    >
    const schema = tools.suggestRoute.inputSchema
    expect(schema?.safeParse).toBeTypeOf('function')
    const r = schema!.safeParse!({}) as {
      success: boolean
      data?: { distanceKm: unknown; terrain: unknown; place: unknown }
    }
    expect(r.success).toBe(true)
    expect(r.data?.distanceKm).toBeNull()
    expect(r.data?.terrain).toBeNull()
    expect(r.data?.place).toBeNull()
    // Explicit nulls also pass.
    expect(schema!.safeParse!({ distanceKm: null, terrain: null, place: null }).success).toBe(true)
    // Real values pass; enum is still enforced.
    expect(schema!.safeParse!({ distanceKm: 10, terrain: 'uphill', place: 'park' }).success).toBe(true)
    expect(schema!.safeParse!({ terrain: 'bogus' }).success).toBe(false)
  })

  it('suggestRoute.execute returns needsLocation (not a throw) when location is unresolved (gotcha #36)', async () => {
    // Offline + deterministic: a stub Supabase where every resolveStart lookup
    // (profile home, recent activities) returns no data → the service throws
    // NO_LOCATION → execute MUST catch it and return { needsLocation: true }.
    const emptyBuilder = () => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      Object.assign(chain, {
        select: self,
        eq: self,
        order: self,
        limit: self,
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => ({ data: null, error: null }),
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
          resolve({ data: [], error: null }),
      })
      return chain
    }
    const offlineSupabase = {
      from: () => emptyBuilder(),
    } as unknown as SupabaseClient<Database>

    const tools = buildCoachTools(offlineSupabase, 'user-1') as unknown as Record<
      string,
      { execute: (input: unknown, ...rest: unknown[]) => Promise<{ needsLocation?: boolean; message?: string }> }
    >
    const result = await tools.suggestRoute.execute({
      distanceKm: null,
      terrain: null,
      place: null,
    })
    expect(result.needsLocation).toBe(true)
    expect(typeof result.message).toBe('string')
  })

  it('updateSessionStatus accepts a non-UUID sessionId at the schema level (regression)', () => {
    // Same trap as getBestSplits: a strict uuid() would reject the whole call and
    // kill the turn. The schema must accept any string; execute() validates and
    // returns a graceful error instead.
    const tools = buildCoachTools(stubSupabase, 'user-1') as Record<
      string,
      { inputSchema?: { safeParse?: (v: unknown) => { success: boolean } } }
    >
    const schema = tools.updateSessionStatus.inputSchema
    // No `notes` sent → must pass (notes nullable+default), not fail as "Required".
    expect(schema!.safeParse!({ sessionId: 'not-a-uuid', status: 'completed' }).success).toBe(true)
    expect(schema!.safeParse!({ sessionId: 'x', status: 'skipped', notes: null }).success).toBe(true)
    // enum is still enforced
    expect(schema!.safeParse!({ sessionId: 'x', status: 'bogus' }).success).toBe(false)
  })
  it('generatePlan schema accepts the all-omitted payload as nulls (gotcha #36)', () => {
    const tools = buildCoachTools(stubSupabase, 'user-1') as Record<
      string,
      { inputSchema?: { safeParse?: (v: unknown) => { success: boolean; data?: unknown } } }
    >
    const schema = tools.generatePlan.inputSchema!
    const r = schema.safeParse!({}) as {
      success: boolean
      data?: { confirmed: unknown; goal: unknown; goalDate: unknown }
    }
    expect(r.success).toBe(true)
    expect(r.data).toEqual({
      confirmed: false,
      goal: null,
      goalDate: null,
      unavailableWeekdays: null,
      notes: null,
      raceDistance: null,
      raceDistanceKm: null,
      targetTimeMinutes: null,
      maxWeeklyKm: null,
      maxLongRunKm: null,
      taperDays: null,
    })
    expect(schema.safeParse!({ raceDistance: '10k', targetTimeMinutes: 40 }).success).toBe(true)
    expect(schema.safeParse!({ raceDistance: '7k' }).success).toBe(false)
    // A non-ISO date must not reject the call at the schema; execute() handles it.
    expect(schema.safeParse!({ confirmed: true, goal: 'marathon', goalDate: 'November' }).success).toBe(true)
  })

  it('generatePlan.execute returns a structured error for a bad goalDate (no throw)', async () => {
    const tools = buildCoachTools(stubSupabase, 'user-1') as unknown as Record<
      string,
      { execute: (input: unknown) => Promise<{ created: boolean; error?: string }> }
    >
    const r = await tools.generatePlan.execute({ confirmed: true, goal: null, goalDate: 'November' })
    expect(r.created).toBe(false)
    expect(r.error).toMatch(/YYYY-MM-DD/)
  })

  it('generatePlan.execute rejects an unknown weekday before generating (no throw)', async () => {
    const tools = buildCoachTools(stubSupabase, 'user-1') as unknown as Record<
      string,
      { execute: (input: unknown) => Promise<{ created: boolean; error?: string }> }
    >
    const r = await tools.generatePlan.execute({ confirmed: true, goal: null, goalDate: null, unavailableWeekdays: ['funday'], notes: null })
    expect(r.created).toBe(false)
    expect(r.error).toMatch(/weekday/i)
  })

  describe('generatePlan race inputs', () => {
    type Exec = (input: unknown) => Promise<Record<string, unknown> & { created: boolean; error?: string }>
    const run = async (input: Record<string, unknown>) => {
      const fake = makeFakeSupabase({ tables: { training_plans: [] } })
      const tools = buildCoachTools(fake.client, 'user-1') as unknown as Record<string, { execute: Exec }>
      return tools.generatePlan.execute({
        confirmed: false, goal: null, goalDate: null, unavailableWeekdays: null, notes: null,
        raceDistance: null, raceDistanceKm: null, targetTimeMinutes: null, maxWeeklyKm: null, maxLongRunKm: null, taperDays: null,
        ...input,
      })
    }

    it('previews the race, its weekday and the effective limits', async () => {
      const r = await run({ raceDistance: '10k', targetTimeMinutes: 40, goalDate: '2026-12-06', maxLongRunKm: 500 })
      expect(r.needsConfirmation).toBe(true)
      const w = r.willCreate as { race: Record<string, unknown>; limits: Record<string, unknown> }
      expect(w.race).toMatchObject({ distanceKm: '10', targetTime: '40:00', raceDate: '2026-12-06', raceWeekday: 'sunday' })
      expect(w.limits).toMatchObject({ maxWeeklyKm: 55, maxLongRunKm: 23, taperDays: 8 })
    })

    it('asks for the distance, the date and a valid other-distance instead of guessing', async () => {
      expect((await run({ targetTimeMinutes: 40 })).error).toMatch(/race distance/i)
      expect((await run({ raceDistance: '10k' })).error).toMatch(/race date/i)
      expect((await run({ raceDistance: 'other', goalDate: '2026-12-06' })).error).toMatch(/km/)
      expect((await run({ raceDistance: '10k', goalDate: '2026-12-06', targetTimeMinutes: 5 })).error).toMatch(/realistic/)
    })
  })

  it('adjustUpcomingSessions schema accepts non-UUID ids and omitted optional fields (gotcha #36)', () => {
    const tools = buildCoachTools(stubSupabase, 'user-1') as Record<
      string,
      { inputSchema?: { safeParse?: (v: unknown) => { success: boolean; data?: unknown } } }
    >
    const schema = tools.adjustUpcomingSessions.inputSchema!
    const r = schema.safeParse!({ adjustments: [{ sessionId: 'latest' }] }) as {
      success: boolean
      data?: { adjustments: Record<string, unknown>[] }
    }
    expect(r.success).toBe(true)
    expect(r.data?.adjustments[0]).toEqual({
      sessionId: 'latest',
      scheduledDate: null,
      sessionType: null,
      description: null,
      targetDistanceM: null,
      targetDurationS: null,
      targetHrZone: null,
      reason: null,
    })
    expect(schema.safeParse!({}).success).toBe(true)
    // Out-of-range numbers are not schema errors (clamped/ignored in execute).
    expect(
      schema.safeParse!({ adjustments: [{ sessionId: 'x', targetHrZone: 9, targetDistanceM: -1 }] }).success
    ).toBe(true)
  })

  it('adjustUpcomingSessions.execute with no adjustments returns a message, not a throw', async () => {
    const tools = buildCoachTools(stubSupabase, 'user-1') as unknown as Record<
      string,
      { execute: (input: unknown) => Promise<{ adjusted: unknown[]; message?: string }> }
    >
    const r = await tools.adjustUpcomingSessions.execute({ adjustments: [] })
    expect(r.adjusted).toEqual([])
    expect(r.message).toBeTruthy()
  })
})

describe('addActivity startedAt (athlete-local time)', () => {
  type Out = {
    saved: boolean
    needsConfirmation?: boolean
    error?: string
    activityId?: string
    draft?: { startedAt: string }
    startedAtLocal?: string
  }
  const base = { sportType: 'football', durationS: 3600, distanceM: null, avgHrBpm: null, maxHrBpm: null, avgPaceSPerKm: null, rpe: null, notes: null, strength: [] }
  const run = async (
    input: Record<string, unknown>,
    tz: string | null,
    fake = makeFakeSupabase()
  ) => {
    const tools = buildCoachTools(fake.client as unknown as SupabaseClient<Database>, 'user-1', undefined, tz) as unknown as Record<
      string,
      { execute: (i: unknown) => Promise<Out> }
    >
    return tools.addActivity.execute({ ...base, ...input })
  }

  it('returns a draft (not an error) for "today at noon" local time in Europe/Paris', async () => {
    for (const startedAt of ['2026-12-07T12:00', '2026-12-07 12:00', '2026-12-07T12:00:00']) {
      const r = await run({ confirmed: false, startedAt }, 'Europe/Paris')
      expect(r.error).toBeUndefined()
      expect(r.needsConfirmation).toBe(true)
      expect(r.draft?.startedAt).toBe('2026-12-07T11:00:00.000Z')
      expect(r.startedAtLocal).toBe('2026-12-07 12:00')
    }
  })

  it('confirmed=true saves the correct UTC instant', async () => {
    const fake = makeFakeSupabase()
    const r = await run({ confirmed: true, startedAt: '2026-12-07T12:00' }, 'Europe/Paris', fake)
    expect(r.saved).toBe(true)
    const insert = fake.calls.find((c) => c.table === 'activities' && c.op === 'insert')
    expect((insert?.payload as { started_at: string }).started_at).toBe('2026-12-07T11:00:00.000Z')
  })

  it('keeps an explicit offset and returns an actionable error for unreadable input', async () => {
    const ok = await run({ confirmed: false, startedAt: '2026-12-07T12:00:00+01:00' }, 'Asia/Tokyo')
    expect(ok.draft?.startedAt).toBe('2026-12-07T11:00:00.000Z')
    const bad = await run({ confirmed: false, startedAt: 'today at noon' }, 'Europe/Paris')
    expect(bad.saved).toBe(false)
    expect(bad.error).toMatch(/YYYY-MM-DDTHH:mm/)
  })
})

describe('getRecentActivities returns values already formatted (a raw 325 s/km was read back as 3:25)', () => {
  const row = {
    id: 'a1', user_id: 'user-1', sport_type: 'run', started_at: '2026-12-13T11:00:00.000Z', duration_s: 4658,
    distance_m: 14320, avg_hr_bpm: 166, avg_pace_s_per_km: 325, training_load: 186, rpe: null, notes: 'Course à pied le midi',
  }
  const exec = async (opts: { units?: 'metric' | 'imperial'; locale?: string; tz?: string } = {}) => {
    const f = makeFakeSupabase({ tables: { activities: [row] } })
    const tools = buildCoachTools(f.client as unknown as SupabaseClient<Database>, 'user-1', undefined, opts.tz ?? 'Europe/Paris', undefined, opts.locale ?? 'en', undefined, opts.units) as unknown as Record<string, { execute: (a: unknown) => Promise<{ activities: Record<string, unknown>[] }> }>
    return (await tools.getRecentActivities.execute({ limit: 1 })).activities[0]
  }

  it('gives the pace, duration, distance and local start time as text, with no raw seconds to misread', async () => {
    const a = await exec()
    expect(a).toMatchObject({ id: 'a1', sport: 'run', startedAtLocal: '2026-12-13 12:00', distance: '14.32 km', duration: '1:17:38', avgPace: '5:25 /km', avgHrBpm: 166 })
    expect(a).not.toHaveProperty('avg_pace_s_per_km')
    expect(a).not.toHaveProperty('duration_s')
    expect(a).not.toHaveProperty('distance_m')
    expect(a).not.toHaveProperty('started_at')
  })

  it('follows the athlete units and language', async () => {
    const fr = await exec({ locale: 'fr' })
    expect(fr.distance).toBe('14,32 km')
    const imperial = await exec({ units: 'imperial' })
    expect(imperial).toMatchObject({ distance: '8.90 mi', avgPace: '8:43 /mi' })
  })

  it('leaves missing values null instead of inventing them', async () => {
    const f = makeFakeSupabase({ tables: { activities: [{ ...row, distance_m: null, avg_pace_s_per_km: null, duration_s: null }] } })
    const tools = buildCoachTools(f.client as unknown as SupabaseClient<Database>, 'user-1') as unknown as Record<string, { execute: (a: unknown) => Promise<{ activities: Record<string, unknown>[] }> }>
    const a = (await tools.getRecentActivities.execute({ limit: 1 })).activities[0]
    expect([a.distance, a.duration, a.avgPace]).toEqual([null, null, null])
  })
})

describe('buildCoachTools feature toggle', () => {
  const ALWAYS = EXPECTED_TOOLS.filter((t) => t !== 'suggestRoute' && t !== 'askNutritionist')
  const names = (f?: EnabledFeatures) =>
    Object.keys(buildCoachToolsBase(stubSupabase, 'user-1', stubAdmin, undefined, undefined, undefined, undefined, undefined, undefined, f)).sort()

  it('offers neither the nutrition nor the route tool when features are omitted (fail closed)', () => {
    expect(names()).toEqual([...ALWAYS].sort())
  })
  it('offers neither when both are off', () => {
    expect(names(NO_FEATURES)).toEqual([...ALWAYS].sort())
  })
  it('adds only askNutritionist for nutrition', () => {
    expect(names({ routes: false, nutrition: true })).toEqual([...ALWAYS, 'askNutritionist'].sort())
  })
  it('adds only suggestRoute for routes', () => {
    expect(names({ routes: true, nutrition: false })).toEqual([...ALWAYS, 'suggestRoute'].sort())
  })
})
