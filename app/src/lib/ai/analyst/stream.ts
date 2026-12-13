import { asAnalystTable, encodeContextBlock, encodeTableBlock, type AnalysisContext, type AnalystTable } from './table-block'

/** Minimal shape of the chunks we read from Mastra's `fullStream`. */
export interface StreamChunk {
  type: string
  payload?: { text?: string; result?: unknown; isError?: boolean }
}

/** Valid tables carried by one tool result: `table` (one) and/or `tables` (several). */
export function tablesFromResult(result: unknown): AnalystTable[] {
  if (!result || typeof result !== 'object') return []
  const r = result as { table?: unknown; tables?: unknown }
  const found: AnalystTable[] = []
  const one = asAnalystTable(r.table)
  if (one) found.push(one)
  if (Array.isArray(r.tables)) {
    for (const t of r.tables) {
      const parsed = asAnalystTable(t)
      if (parsed) found.push(parsed)
    }
  }
  return found
}

/**
 * Turn an agent's full stream into the chat text stream: the model's text, plus a fenced
 * table block each time a tool returns tables. The tables come from the tool result, never
 * from the model's text, so the numbers shown are exactly the computed ones.
 */
export async function* textWithTablesStream(fullStream: AsyncIterable<StreamChunk>): AsyncGenerator<string> {
  for await (const chunk of fullStream) {
    if (chunk.type === 'text-delta' && typeof chunk.payload?.text === 'string') {
      yield chunk.payload.text
    } else if (chunk.type === 'tool-result' && !chunk.payload?.isError) {
      for (const table of tablesFromResult(chunk.payload?.result)) yield encodeTableBlock(table)
      const context = (chunk.payload?.result as { context?: AnalysisContext } | undefined)?.context
      if (context && Array.isArray(context.runs) && context.runs.length) yield encodeContextBlock(context)
    }
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The runs and laps a set of analyst tool results used: every object with a real activityId and a
 * date, and every lap list (shownLaps, comparedLaps) next to an activityId. Deterministic: in order
 * of appearance, de-duplicated, at most 6 runs.
 */
export function contextFromResults(results: unknown[]): AnalysisContext {
  const runs = new Map<string, AnalysisContext['runs'][number]>()
  const laps = new Map<string, number[]>()
  const visit = (v: unknown, depth: number) => {
    if (!v || typeof v !== 'object' || depth > 3) return
    if (Array.isArray(v)) {
      for (const x of v) visit(x, depth + 1)
      return
    }
    const o = v as Record<string, unknown>
    if (typeof o.activityId === 'string' && UUID.test(o.activityId) && typeof o.date === 'string' && !runs.has(o.activityId) && runs.size < 6) {
      runs.set(o.activityId, {
        activityId: o.activityId,
        date: o.date,
        ...(typeof o.startTime === 'string' ? { startTime: o.startTime } : {}),
        ...(typeof o.distanceM === 'number' ? { distanceM: o.distanceM } : {}),
      })
    }
    const lapList = Array.isArray(o.comparedLaps) ? o.comparedLaps : Array.isArray(o.shownLaps) ? o.shownLaps : null
    const owner = typeof o.referenceActivityId === 'string' ? o.referenceActivityId : typeof o.activityId === 'string' ? o.activityId : null
    if (lapList && owner && UUID.test(owner)) laps.set(owner, lapList.filter((n): n is number => typeof n === 'number'))
    for (const [k, x] of Object.entries(o)) if (k !== 'table' && k !== 'tables') visit(x, depth + 1)
  }
  for (const r of results) visit(r, 0)
  return { runs: [...runs.values()], laps: [...laps.entries()].map(([activityId, l]) => ({ activityId, laps: l })) }
}
