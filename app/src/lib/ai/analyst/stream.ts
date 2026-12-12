import { asAnalystTable, encodeTableBlock, type AnalystTable } from './table-block'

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
    }
  }
}
