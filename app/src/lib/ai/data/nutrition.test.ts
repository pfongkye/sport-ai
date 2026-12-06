import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  plannedSessionsForDate,
  recipeCandidates,
  recipeLikeCounts,
  suggestionSignals,
  userNutritionPreferences,
  userWeightKg,
} from './nutrition'

type Call = { table?: string; fn?: string; ops: Array<[string, unknown[]]> }

/** Chainable stub that records calls and resolves to `result` when awaited or on maybeSingle. */
function stub(result: { data: unknown; error: unknown }) {
  const calls: Call[] = []
  const chain = (call: Call): unknown =>
    new Proxy(
      {},
      {
        get: (_t, prop: string) => {
          if (prop === 'then') return (res: (v: unknown) => void) => res(result)
          return (...args: unknown[]) => {
            call.ops.push([prop, args])
            return prop === 'maybeSingle' ? Promise.resolve(result) : chain(call)
          }
        },
      }
    )
  const client = {
    from: (table: string) => {
      const c: Call = { table, ops: [] }
      calls.push(c)
      return chain(c)
    },
    rpc: (fn: string, args: unknown) => {
      const c: Call = { fn, ops: [['args', [args]]] }
      calls.push(c)
      return Promise.resolve(result)
    },
  }
  return { client: client as unknown as SupabaseClient, calls }
}

describe('nutrition data queries', () => {
  it('plannedSessionsForDate filters by user and date', async () => {
    const { client, calls } = stub({ data: [{ id: 's1' }], error: null })
    const rows = await plannedSessionsForDate(client, 'u1', '2026-05-01')
    expect(rows).toHaveLength(1)
    expect(calls[0].table).toBe('planned_sessions')
    expect(calls[0].ops).toContainEqual(['eq', ['user_id', 'u1']])
    expect(calls[0].ops).toContainEqual(['eq', ['scheduled_date', '2026-05-01']])
  })

  it('recipeCandidates filters by slot when given', async () => {
    const { client, calls } = stub({ data: [], error: null })
    await recipeCandidates(client, { slot: 'post' })
    expect(calls[0].table).toBe('recipes')
    expect(calls[0].ops).toContainEqual(['eq', ['meal_slot', 'post']])
  })

  it('recipeLikeCounts maps rpc rows and skips the call for no ids', async () => {
    const { client, calls } = stub({ data: [{ recipe_id: 'r1', like_count: '3' }], error: null })
    expect((await recipeLikeCounts(client, [])).size).toBe(0)
    expect(calls).toHaveLength(0)
    const counts = await recipeLikeCounts(client, ['r1', 'r2'])
    expect(counts.get('r1')).toBe(3)
    expect(calls[0].fn).toBe('recipe_like_counts')
  })

  it('userNutritionPreferences defaults when there is no row', async () => {
    const { client } = stub({ data: null, error: null })
    expect(await userNutritionPreferences(client, 'u1')).toEqual({
      diet: 'omnivore',
      allergies: [],
      dislikes: [],
      cuisines: [],
    })
  })

  it('userNutritionPreferences returns stored values', async () => {
    const row = { diet: 'vegan', allergies: ['nuts'], dislikes: ['olives'], cuisines: ['thai'] }
    const { client } = stub({ data: row, error: null })
    expect(await userNutritionPreferences(client, 'u1')).toEqual(row)
  })

  it('throws on query errors', async () => {
    const { client } = stub({ data: null, error: new Error('boom') })
    await expect(userWeightKg(client, 'u1')).rejects.toThrow('boom')
  })

  it('userWeightKg returns null when unset', async () => {
    const { client } = stub({ data: { weight_kg: null }, error: null })
    expect(await userWeightKg(client, 'u1')).toBeNull()
  })
})

describe('suggestionSignals', () => {
  it('keeps the most recent day count and collects skipped ids', () => {
    const { daysSinceSuggested, skippedIds } = suggestionSignals(
      [
        { recipe_id: 'a', suggested_date: '2026-05-08', action: 'suggested' },
        { recipe_id: 'a', suggested_date: '2026-05-01', action: 'skipped' },
        { recipe_id: 'b', suggested_date: '2026-05-10', action: 'liked' },
      ],
      '2026-05-10'
    )
    expect(daysSinceSuggested.get('a')).toBe(2)
    expect(daysSinceSuggested.get('b')).toBe(0)
    expect([...skippedIds]).toEqual(['a'])
  })
})
