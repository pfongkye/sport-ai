import { describe, it, expect } from 'vitest'
import type { Agent } from '@mastra/core/agent'
import { MAX_TABLES_PER_ANSWER, askAnalystAgent } from './analyst'

const table = (n: number) => ({ version: 1, title: `T${n}`, columns: [{ key: 'a', label: 'A' }], rows: [{ kind: 'normal', cells: { a: String(n) } }] })

/** A stand-in agent whose stream yields the given chunks. No model is called. */
function fakeAgent(chunks: unknown[]): Agent {
  return {
    stream: async () => ({
      fullStream: (async function* () {
        for (const c of chunks) yield c
      })(),
    }),
  } as unknown as Agent
}
const text = (t: string) => ({ type: 'text-delta', payload: { text: t } })
const result = (r: unknown) => ({ type: 'tool-result', payload: { result: r } })

describe('askAnalystAgent', () => {
  it('joins the text and keeps the tables in order', async () => {
    const a = await askAnalystAgent(fakeAgent([text('Found '), result({ ok: true, table: table(1) }), text('it.'), result({ ok: true, table: table(2) })]), 'q')
    expect(a.answer).toBe('Found it.')
    expect(a.tables.map((t) => t.title)).toEqual(['T1', 'T2'])
    expect(a.tablesDropped).toBe(0)
    expect(a.clarification).toBeNull()
  })

  it('keeps at most 4 tables and counts the rest, so a guess-every-length run cannot flood the chat', async () => {
    const many = Array.from({ length: 9 }, (_, i) => result({ ok: true, table: table(i) }))
    const a = await askAnalystAgent(fakeAgent(many), 'fastest segments')
    expect(MAX_TABLES_PER_ANSWER).toBe(4)
    expect(a.tables).toHaveLength(4)
    expect(a.tablesDropped).toBe(5)
  })

  it('surfaces a needsClarification stop with its question and options', async () => {
    const a = await askAnalystAgent(
      fakeAgent([result({ ok: false, error: 'needs_clarification', question: 'Which length?', options: ['100 m', '400 m'] }), text('Waiting.')]),
      'compare my runs'
    )
    expect(a.clarification).toEqual({ question: 'Which length?', options: ['100 m', '400 m'] })
  })

  it('ignores failed tool calls and results without tables', async () => {
    const a = await askAnalystAgent(
      fakeAgent([{ type: 'tool-result', payload: { isError: true, result: { table: table(1) } } }, result({ ok: false, error: 'no_run', message: 'none' })]),
      'q'
    )
    expect(a.tables).toEqual([])
    expect(a.clarification).toBeNull()
  })
})
