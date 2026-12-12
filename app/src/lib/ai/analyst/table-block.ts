/**
 * Structured table the analyst agent shows in the chat.
 *
 * The server builds it from tool results (numbers never pass through the model's text) and
 * writes it into the reply stream as a fenced block:
 *
 *   ```sportai-table
 *   {"version":1, ...}
 *   ```
 *
 * The chat renders that block as a real table. Stored messages keep the block, so the table
 * is still there when the chat is reopened. This file has no server dependencies: the chat
 * (client) and the route (server) both import it.
 */

export const TABLE_FENCE = 'sportai-table'

export type TableRowKind = 'normal' | 'work' | 'rest' | 'set' | 'summary'

export interface TableColumn {
  key: string
  label: string
  align?: 'left' | 'right'
}

export interface TableRow {
  kind: TableRowKind
  /** Display strings by column key. A `set` row only uses the first column and spans the table. */
  cells: Record<string, string>
}

export interface AnalystTable {
  version: 1
  title: string
  subtitle?: string
  columns: TableColumn[]
  rows: TableRow[]
  footnotes?: string[]
}

const ROW_KINDS: TableRowKind[] = ['normal', 'work', 'rest', 'set', 'summary']

/** The fenced block to append to a reply for this table. */
export function encodeTableBlock(table: AnalystTable): string {
  return `\n\n\`\`\`${TABLE_FENCE}\n${JSON.stringify(table)}\n\`\`\`\n\n`
}

/** Parse and validate the JSON inside a fenced block. null when it is not a well-formed table. */
export function parseTableBlock(json: string): AnalystTable | null {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return null
  }
  return asAnalystTable(data)
}

/** Validate an unknown value as an AnalystTable (used for the block text and for tool results). */
export function asAnalystTable(data: unknown): AnalystTable | null {
  if (!data || typeof data !== 'object') return null
  const t = data as Partial<AnalystTable>
  if (t.version !== 1 || typeof t.title !== 'string') return null
  if (!Array.isArray(t.columns) || t.columns.length === 0) return null
  if (!t.columns.every((c) => c && typeof c.key === 'string' && typeof c.label === 'string')) return null
  if (!Array.isArray(t.rows)) return null
  const rowsOk = t.rows.every(
    (r) => r && ROW_KINDS.includes(r.kind) && r.cells && typeof r.cells === 'object'
  )
  if (!rowsOk) return null
  return t as AnalystTable
}
