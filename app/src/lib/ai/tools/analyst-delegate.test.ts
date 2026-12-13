import { describe, it, expect, vi } from 'vitest'
import { buildAskRunAnalystTool } from './analyst-delegate'
import { buildCoachTools } from './index'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { tablesFromResult } from '../analyst/stream'

const table = { version: 1 as const, title: 'T', columns: [{ key: 'a', label: 'A' }], rows: [{ kind: 'normal' as const, cells: { a: '1' } }] }

type Exec = (a: { question: string }) => Promise<Record<string, unknown>>
const exec = (t: unknown) => (t as { execute: Exec }).execute

describe('askRunAnalyst', () => {
  it('passes the question to the analyst and returns its answer with the tables', async () => {
    const run = vi.fn(async () => ({ answer: 'Four reps found.', tables: [table], tablesDropped: 0 }))
    const r = await exec(buildAskRunAnalystTool(run))({ question: '  My 4 fastest 100 m on 2026-10-06  ' })
    expect(run).toHaveBeenCalledWith('My 4 fastest 100 m on 2026-10-06')
    expect(r.ok).toBe(true)
    expect(r.answer).toBe('Four reps found.')
    expect(tablesFromResult(r)).toEqual([table])
    expect(String(r.note)).toContain('Do not repeat')
  })

  it('tells the coach when tables were dropped and never to write a table itself', async () => {
    const r = await exec(buildAskRunAnalystTool(async () => ({ answer: 'Many lengths.', tables: [table], tablesDropped: 12 })))({ question: 'fastest segments' })
    expect(r.tablesDropped).toBe(12)
    expect(String(r.note)).toContain('12 more table(s) were not shown')
    expect(String(r.note)).toContain('limit is 4')
    expect(String(r.note)).toContain('never write a table yourself')
  })

  it('pauses on a clarification: no answer, no tables, the coach is told to ask', async () => {
    const q = { question: 'Which runs?', options: ['My last 3 runs', 'My last 5 runs'] }
    const r = await exec(buildAskRunAnalystTool(async () => ({ answer: 'Maybe the last 3.', tables: [table], tablesDropped: 0, clarification: q })))({ question: 'compare my runs' })
    expect(r).toMatchObject({ ok: false, needsClarification: q })
    expect(r.answer).toBeUndefined()
    expect(r.tables).toBeUndefined()
    expect(String(r.message)).toContain('do not choose for the athlete')
  })

  it('passes the runs and laps used back to the coach, and leaves them out when empty', async () => {
    const context = { runs: [{ activityId: '550e8400-e29b-41d4-a716-4466554400d0', date: '2026-12-13' }], laps: [] }
    const r = await exec(buildAskRunAnalystTool(async () => ({ answer: 'ok', tables: [table], tablesDropped: 0, context })))({ question: 'q' })
    expect(r.context).toEqual(context)
    const none = await exec(buildAskRunAnalystTool(async () => ({ answer: 'ok', tables: [], tablesDropped: 0, context: { runs: [], laps: [] } })))({ question: 'q' })
    expect(none.context).toBeUndefined()
  })

  it('reports failures and empty answers without throwing', async () => {
    const boom = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = await exec(buildAskRunAnalystTool(async () => { throw new Error('model down') }))({ question: 'x' })
    expect(failing).toMatchObject({ ok: false })
    expect(String(failing.message)).not.toContain('model down')
    const empty = await exec(buildAskRunAnalystTool(async () => ({ answer: '', tables: [], tablesDropped: 0 })))({ question: 'x' })
    expect(empty).toMatchObject({ ok: false })
    expect(await exec(buildAskRunAnalystTool())({ question: 'x' })).toMatchObject({ ok: false })
    expect(await exec(buildAskRunAnalystTool(async () => ({ answer: 'a', tables: [], tablesDropped: 0 })))({ question: '   ' })).toMatchObject({ ok: false })
    boom.mockRestore()
  })

  it('is on the coach and reaches the analyst runner', async () => {
    const run = vi.fn(async () => ({ answer: 'ok', tables: [], tablesDropped: 0 }))
    const tools = buildCoachTools({} as unknown as SupabaseClient<Database>, 'u1', undefined, null, undefined, 'en', run)
    const r = await exec(tools.askRunAnalyst)({ question: 'Splits of my last run' })
    expect(run).toHaveBeenCalledTimes(1)
    expect(r.ok).toBe(true)
  })
})
