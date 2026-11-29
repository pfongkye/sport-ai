import { describe, it, expect } from 'vitest'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { GOAL_MAX_LENGTH, normalizeGoal, setPrimaryGoal } from './goal'

describe('normalizeGoal', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeGoal('  Run   a\n half  marathon ')).toEqual({ ok: true, goal: 'Run a half marathon' })
  })
  it('clears on empty or blank input', () => {
    expect(normalizeGoal('')).toEqual({ ok: true, goal: null })
    expect(normalizeGoal('   ')).toEqual({ ok: true, goal: null })
  })
  it('accepts exactly the max length and rejects longer', () => {
    expect(normalizeGoal('a'.repeat(GOAL_MAX_LENGTH))).toMatchObject({ ok: true })
    expect(normalizeGoal('a'.repeat(GOAL_MAX_LENGTH + 1))).toEqual({ ok: false, key: 'api.goalTooLong' })
  })
  it('rejects non-strings', () => {
    for (const v of [undefined, null, 5, {}, ['x']]) {
      expect(normalizeGoal(v)).toEqual({ ok: false, key: 'api.goalInvalid' })
    }
  })
})

describe('setPrimaryGoal', () => {
  const tables = () => ({
    profiles: [
      { id: 'u1', primary_goal: 'Old' },
      { id: 'u2', primary_goal: 'Other' },
    ],
  })

  it('updates only the caller profile', async () => {
    const { client, tables: t } = makeFakeSupabase({ tables: tables() })
    expect(await setPrimaryGoal(client, 'u1', 'New')).toEqual({ ok: true, goal: 'New' })
    expect(t.profiles.find((p) => p.id === 'u1')?.primary_goal).toBe('New')
    expect(t.profiles.find((p) => p.id === 'u2')?.primary_goal).toBe('Other')
  })
  it('clears with null', async () => {
    const { client, tables: t } = makeFakeSupabase({ tables: tables() })
    expect(await setPrimaryGoal(client, 'u1', null)).toEqual({ ok: true, goal: null })
    expect(t.profiles.find((p) => p.id === 'u1')?.primary_goal).toBeNull()
  })
  it('returns 404 when there is no profile row', async () => {
    const { client } = makeFakeSupabase({ tables: tables() })
    expect(await setPrimaryGoal(client, 'nobody', 'x')).toMatchObject({ ok: false, status: 404 })
  })
  it('returns 500 when the update fails', async () => {
    const { client } = makeFakeSupabase({ tables: tables(), failOn: ['profiles.update'] })
    expect(await setPrimaryGoal(client, 'u1', 'x')).toMatchObject({ ok: false, status: 500 })
  })
})
