import { describe, it, expect } from 'vitest'
import { compactForModel, encodeContextBlock, encodeTableBlock, summarizeTable, type AnalystTable } from './table-block'
import { contextFromResults, textWithTablesStream } from './stream'

const A = '550e8400-e29b-41d4-a716-4466554400d0'
const B = '550e8400-e29b-41d4-a716-4466554400d1'
const table: AnalystTable = { version: 1, title: 'Recorded laps', subtitle: '2026-12-13 · 14.32 km', columns: [{ key: 'i', label: 'Rank' }, { key: 'p', label: '2026-12-07\n(same stretch)' }], rows: [{ kind: 'normal', cells: { i: '1', p: '4:34 /km' } }, { kind: 'summary', cells: { i: 'Total' } }] }

describe('contextFromResults', () => {
  it('collects the runs and lap numbers a set of tool results used, in order, de-duplicated', () => {
    const results = [
      { ok: true, activityId: A, date: '2026-12-13', startTime: '12:00', distanceM: 14320, shownLaps: [1, 3, 5] },
      { ok: true, referenceActivityId: A, reference: { activityId: A, date: '2026-12-13' }, comparedLaps: [1, 3], laps: [{ others: [{ activityId: B }] }], notCompared: [{ activityId: B, date: '2026-12-07', reason: 'no_gps' }] },
      { ok: false, error: 'x' },
      'text',
      null,
    ]
    expect(contextFromResults(results)).toEqual({
      runs: [
        { activityId: A, date: '2026-12-13', startTime: '12:00', distanceM: 14320 },
        { activityId: B, date: '2026-12-07' },
      ],
      laps: [{ activityId: A, laps: [1, 3] }],
    })
  })

  it('ignores ids that are not UUIDs and objects without a date, and caps at 6 runs', () => {
    expect(contextFromResults([{ activityId: 'latest', date: '2026-12-13' }, { activityId: A }]).runs).toEqual([])
    const many = Array.from({ length: 9 }, (_, i) => ({ activityId: `550e8400-e29b-41d4-a716-44665544000${i}`, date: '2026-12-01' }))
    expect(contextFromResults(many).runs).toHaveLength(6)
  })
})

describe('compactForModel', () => {
  it('replaces tables and context blocks with one-line text and keeps the prose', () => {
    const content = 'Before.' + encodeTableBlock(table) + encodeContextBlock({ runs: [{ activityId: A, date: '2026-12-13', startTime: '12:00', distanceM: 14320 }], laps: [{ activityId: A, laps: [1, 3] }] }) + 'After.'
    const out = compactForModel(content)
    expect(out).toContain('Before.')
    expect(out).toContain('After.')
    expect(out).toContain('[Table shown to the athlete: Recorded laps (2026-12-13 · 14.32 km). Rank | 2026-12-07 (same stretch): 1 | 4:34 /km; Total | ]')
    expect(out).toContain(`[Analysis used: runs 2026-12-13 12:00 14.32 km = activityId ${A}; laps 1, 3 of activityId ${A}]`)
    expect(out).not.toContain('```')
  })

  it('drops malformed blocks and leaves other code blocks alone', () => {
    expect(compactForModel('a```sportai-table\n{bad\n```b')).toBe('ab')
    expect(compactForModel('a```sportai-context\nnull\n```b')).toBe('ab')
    expect(compactForModel('```js\nx\n```')).toBe('```js\nx\n```')
  })

  it('caps very long tables at 30 rows', () => {
    const long = { ...table, rows: Array.from({ length: 40 }, (_, i) => ({ kind: 'normal' as const, cells: { i: String(i + 1), p: 'x' } })) }
    expect(summarizeTable(long)).toContain('; ... 10 more rows]')
  })
})

describe('textWithTablesStream', () => {
  it('writes the context block after the tables of an askRunAnalyst result', async () => {
    async function* gen() {
      yield { type: 'tool-result', payload: { result: { ok: true, answer: 'x', tables: [table], context: { runs: [{ activityId: A, date: '2026-12-13' }], laps: [] } } } }
      yield { type: 'tool-result', payload: { result: { ok: true, context: { runs: [], laps: [] } } } }
    }
    let out = ''
    for await (const piece of textWithTablesStream(gen())) out += piece
    expect(out.indexOf('```sportai-table')).toBeLessThan(out.indexOf('```sportai-context'))
    expect(out.match(/```sportai-context/g)).toHaveLength(1)
  })
})
