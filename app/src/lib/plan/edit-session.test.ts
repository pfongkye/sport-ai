import { describe, it, expect } from 'vitest'
import { editSession, parseSessionEdit, MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from './edit-session'
import { makeFakeSupabase } from './__fixtures__/fake-supabase'

const TODAY = '2026-10-15'
const row = (over: Record<string, unknown> = {}) => ({
  id: 's1', plan_id: 'p1', user_id: 'u1', scheduled_date: '2026-10-20', status: 'pending', completed_activity_id: null,
  sport_type: 'run', session_type: 'tempo', description: 'Old text', target_distance_m: 10000, target_duration_s: null, target_hr_zone: 4, ai_notes: 'note', ...over,
})

describe('parseSessionEdit', () => {
  it('trims text and turns blank or null into null (clear)', () => {
    expect(parseSessionEdit({ title: '  Five-a-side  ', description: '   ' })).toEqual({
      ok: true,
      edit: { title: 'Five-a-side', description: null },
    })
    expect(parseSessionEdit({ title: null })).toEqual({ ok: true, edit: { title: null } })
  })
  it('leaves absent keys out', () => {
    expect(parseSessionEdit({ sportType: 'football' })).toEqual({ ok: true, edit: { sportType: 'football' } })
  })
  it('refuses anything else instead of guessing', () => {
    expect(parseSessionEdit({})).toMatchObject({ ok: false })
    expect(parseSessionEdit({ unknown: 1 })).toMatchObject({ ok: false })
    expect(parseSessionEdit(null)).toMatchObject({ ok: false })
    expect(parseSessionEdit([])).toMatchObject({ ok: false })
    expect(parseSessionEdit({ title: 5 })).toMatchObject({ ok: false })
    expect(parseSessionEdit({ sportType: 'swim' })).toMatchObject({ ok: false })
    expect(parseSessionEdit({ title: 'x'.repeat(MAX_TITLE_LENGTH + 1) })).toMatchObject({ ok: false })
    expect(parseSessionEdit({ description: 'x'.repeat(MAX_DESCRIPTION_LENGTH + 1) })).toMatchObject({ ok: false })
  })
  it('accepts targets and null to remove one', () => {
    expect(parseSessionEdit({ targetDistanceM: 14000, targetDurationS: 4603, targetHrZone: 2 })).toEqual({
      ok: true,
      edit: { targetDistanceM: 14000, targetDurationS: 4603, targetHrZone: 2 },
    })
    expect(parseSessionEdit({ targetHrZone: null })).toEqual({ ok: true, edit: { targetHrZone: null } })
  })
  it.each([
    { targetDistanceM: 0 },
    { targetDistanceM: 250001 },
    { targetDistanceM: 1500.5 },
    { targetDistanceM: '14000' },
    { targetDurationS: 0 },
    { targetDurationS: 86401 },
    { targetDurationS: -5 },
    { targetHrZone: 0 },
    { targetHrZone: 6 },
    { targetHrZone: 2.5 },
    { targetHrZone: NaN },
  ])('refuses %j without clamping', (body) => expect(parseSessionEdit(body)).toMatchObject({ ok: false }))
  it('accepts texts at the limit', () => {
    expect(parseSessionEdit({ title: 'x'.repeat(MAX_TITLE_LENGTH), description: 'y'.repeat(MAX_DESCRIPTION_LENGTH) }).ok).toBe(true)
  })
})

describe('editSession', () => {
  it('changes sport, title and description and nothing else', async () => {
    const { client, tables } = makeFakeSupabase({ rlsUserId: 'u1', tables: { planned_sessions: [row()] } })
    const r = await editSession(client, 'u1', 's1', { sportType: 'football', title: 'Five-a-side', description: 'With the team' }, TODAY)
    expect(r).toEqual({
      ok: true, sessionId: 's1', sportType: 'football', title: 'Five-a-side', description: 'With the team',
      targetDistanceM: 10000, targetDurationS: null, targetHrZone: 4, completed: false,
    })
    expect(tables.planned_sessions[0]).toMatchObject({
      sport_type: 'football', session_type: 'Five-a-side', description: 'With the team',
      status: 'pending', scheduled_date: '2026-10-20', target_distance_m: 10000, target_hr_zone: 4, ai_notes: 'note',
    })
  })

  it('changes distance, duration and zone, and removes one with null', async () => {
    const { client, tables } = makeFakeSupabase({
      tables: { planned_sessions: [row({ target_duration_s: 3000 })] },
    })
    const r = await editSession(client, 'u1', 's1', { targetDistanceM: 14000, targetDurationS: 4603, targetHrZone: null }, TODAY)
    expect(r).toMatchObject({ ok: true, targetDistanceM: 14000, targetDurationS: 4603, targetHrZone: null })
    expect(tables.planned_sessions[0]).toMatchObject({
      target_distance_m: 14000, target_duration_s: 4603, target_hr_zone: null, session_type: 'tempo', status: 'pending', ai_notes: 'note',
    })
  })

  it('only touches the fields that were sent', async () => {
    const { client, tables } = makeFakeSupabase({ tables: { planned_sessions: [row()] } })
    await editSession(client, 'u1', 's1', { description: 'New text' }, TODAY)
    expect(tables.planned_sessions[0]).toMatchObject({
      sport_type: 'run', session_type: 'tempo', description: 'New text', target_distance_m: 10000, target_hr_zone: 4,
    })
  })

  it('clears the title and the description with null', async () => {
    const { client, tables } = makeFakeSupabase({ tables: { planned_sessions: [row()] } })
    const r = await editSession(client, 'u1', 's1', { title: null, description: '' }, TODAY)
    expect(r).toMatchObject({ ok: true, title: null, description: null })
    expect(tables.planned_sessions[0]).toMatchObject({ session_type: null, description: null })
  })

  it('keeps a moved session editable and its status', async () => {
    const { client, tables } = makeFakeSupabase({ tables: { planned_sessions: [row({ status: 'modified' })] } })
    expect((await editSession(client, 'u1', 's1', { title: 'Easy' }, TODAY)).ok).toBe(true)
    expect(tables.planned_sessions[0].status).toBe('modified')
  })

  it('allows a session scheduled today', async () => {
    const { client } = makeFakeSupabase({ tables: { planned_sessions: [row({ scheduled_date: TODAY })] } })
    expect((await editSession(client, 'u1', 's1', { title: 'Easy' }, TODAY)).ok).toBe(true)
  })

  it.each([
    ['a past session', { scheduled_date: '2026-10-01' }],
    ['a completed session', { status: 'completed', completed_activity_id: 'a1' }],
    ['a skipped session', { status: 'skipped' }],
  ])('refuses %s with 409 and changes nothing', async (_n, over) => {
    const { client, tables } = makeFakeSupabase({ tables: { planned_sessions: [row(over)] } })
    const r = await editSession(client, 'u1', 's1', { title: 'Changed' }, TODAY)
    expect(r).toMatchObject({ ok: false, status: 409 })
    expect(tables.planned_sessions[0].session_type).toBe('tempo')
  })

  it("404 for another user's session and an unknown id", async () => {
    const { client, tables } = makeFakeSupabase({ tables: { planned_sessions: [row({ user_id: 'u2' })] } })
    expect(await editSession(client, 'u1', 's1', { title: 'x' }, TODAY)).toMatchObject({ ok: false, status: 404 })
    expect(await editSession(client, 'u1', 'nope', { title: 'x' }, TODAY)).toMatchObject({ ok: false, status: 404 })
    expect(tables.planned_sessions[0].session_type).toBe('tempo')
  })

  it('400 for an invalid body, before any read', async () => {
    const { client } = makeFakeSupabase({ failOn: ['planned_sessions.select'], tables: { planned_sessions: [row()] } })
    expect(await editSession(client, 'u1', 's1', { sportType: 'swim' }, TODAY)).toMatchObject({ ok: false, status: 400 })
  })

  it('reports 409 when the UPDATE fails', async () => {
    const { client } = makeFakeSupabase({ failOn: ['planned_sessions.update'], tables: { planned_sessions: [row()] } })
    expect(await editSession(client, 'u1', 's1', { title: 'x' }, TODAY)).toMatchObject({ ok: false, status: 409 })
  })
})

describe('editSession re-matches a saved activity after a sport change', () => {
  const setup = () => {
    const f = makeFakeSupabase({
      tables: {
        user_settings: [{ user_id: 'u1', timezone: 'UTC' }],
        training_plans: [{ id: 'p1', user_id: 'u1', status: 'active', created_at: '1' }],
        planned_sessions: [row({ scheduled_date: TODAY, sport_type: 'football' })],
        activities: [{ id: 'act-1', user_id: 'u1', sport_type: 'run', started_at: `${TODAY}T11:30:00Z` }],
      },
    })
    return f
  }
  it('football to run: the run saved earlier completes the session', async () => {
    const { client, tables } = setup()
    const r = await editSession(client, 'u1', 's1', { sportType: 'run' }, TODAY, 'UTC')
    expect(r).toMatchObject({ ok: true, completed: true })
    expect(tables.planned_sessions[0]).toMatchObject({ sport_type: 'run', status: 'completed', completed_activity_id: 'act-1' })
  })
  it('a title only edit does not re-match, and a non matching sport stays pending', async () => {
    const a = setup()
    expect(await editSession(a.client, 'u1', 's1', { title: 'x' }, TODAY, 'UTC')).toMatchObject({ ok: true, completed: false })
    expect(a.tables.planned_sessions[0].status).toBe('pending')
    const b = setup()
    expect(await editSession(b.client, 'u1', 's1', { sportType: 'gym' }, TODAY, 'UTC')).toMatchObject({ ok: true, completed: false })
  })
})
