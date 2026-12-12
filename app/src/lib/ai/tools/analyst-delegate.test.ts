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
    const run = vi.fn(async () => ({ answer: 'Four reps found.', tables: [table] }))
    const r = await exec(buildAskRunAnalystTool(run))({ question: '  My 4 fastest 100 m on 2026-10-06  ' })
    expect(run).toHaveBeenCalledWith('My 4 fastest 100 m on 2026-10-06')
    expect(r.ok).toBe(true)
    expect(r.answer).toBe('Four reps found.')
    expect(tablesFromResult(r)).toEqual([table])
    expect(String(r.note)).toContain('Do not repeat')
  })

  it('reports failures and empty answers without throwing', async () => {
    const boom = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = await exec(buildAskRunAnalystTool(async () => { throw new Error('model down') }))({ question: 'x' })
    expect(failing).toMatchObject({ ok: false })
    expect(String(failing.message)).not.toContain('model down')
    const empty = await exec(buildAskRunAnalystTool(async () => ({ answer: '', tables: [] })))({ question: 'x' })
    expect(empty).toMatchObject({ ok: false })
    expect(await exec(buildAskRunAnalystTool())({ question: 'x' })).toMatchObject({ ok: false })
    expect(await exec(buildAskRunAnalystTool(async () => ({ answer: 'a', tables: [] })))({ question: '   ' })).toMatchObject({ ok: false })
    boom.mockRestore()
  })

  it('is on the coach and reaches the analyst runner', async () => {
    const run = vi.fn(async () => ({ answer: 'ok', tables: [] }))
    const tools = buildCoachTools({} as unknown as SupabaseClient<Database>, 'u1', undefined, null, undefined, 'en', run)
    const r = await exec(tools.askRunAnalyst)({ question: 'Splits of my last run' })
    expect(run).toHaveBeenCalledTimes(1)
    expect(r.ok).toBe(true)
  })
})
