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
  /** Comparisons also carry a chart; the chat shows it first, with the table one tap away. */
  chart?: AnalystChart
}

/**
 * A comparison as a chart: one category per lap or run along the x axis, one series per run.
 * Values are paces in seconds per `perUnit` (already converted for miles); null = no value
 * (a stretch not run). Built by the server from the same numbers as the table.
 */
export interface AnalystChart {
  version: 1
  metric: 'pace'
  perUnit: 'km' | 'mi'
  xLabel: string
  categories: string[]
  series: { key: string; label: string; values: (number | null)[] }[]
  /** Which form fits first: bars for runs side by side, lines for laps along a run. */
  kind: 'bar' | 'line'
}

/** Validate a chart; null when it cannot be drawn (the chat then shows the table). */
export function asAnalystChart(data: unknown): AnalystChart | null {
  if (!data || typeof data !== 'object') return null
  const c = data as Partial<AnalystChart>
  if (c.version !== 1 || c.metric !== 'pace' || (c.perUnit !== 'km' && c.perUnit !== 'mi')) return null
  if (c.kind !== 'bar' && c.kind !== 'line') return null
  if (!Array.isArray(c.categories) || c.categories.length === 0 || !c.categories.every((x) => typeof x === 'string')) return null
  if (!Array.isArray(c.series) || c.series.length === 0) return null
  const n = c.categories.length
  const ok = c.series.every(
    (s) =>
      s &&
      typeof s.key === 'string' &&
      typeof s.label === 'string' &&
      Array.isArray(s.values) &&
      s.values.length === n &&
      s.values.every((v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v > 0))
  )
  if (!ok) return null
  // Nothing to draw when no series has a value.
  if (!c.series.some((s) => s.values.some((v) => v != null))) return null
  return c as AnalystChart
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

export const CONTEXT_FENCE = 'sportai-context'

/** The runs (and laps) an analysis used, kept in the reply so a follow-up question can refer to them. */
export interface AnalysisContext {
  runs: { activityId: string; date: string; startTime?: string; distanceM?: number | null }[]
  /** Lap numbers shown or compared, per run. */
  laps: { activityId: string; laps: number[] }[]
}

/** Hidden block (the chat does not render it); the coach reads it in the history. */
export function encodeContextBlock(c: AnalysisContext): string {
  return `\n\n\`\`\`${CONTEXT_FENCE}\n${JSON.stringify(c)}\n\`\`\`\n\n`
}

const BLOCK_RE = new RegExp('```(' + TABLE_FENCE + '|' + CONTEXT_FENCE + ')\\n([\\s\\S]*?)\\n```', 'g')
const MAX_SUMMARY_ROWS = 30

function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** Short text for one table: title, columns, then each row as "a | b | c". */
export function summarizeTable(t: AnalystTable): string {
  const head = t.columns.map((c) => oneLine(c.label)).join(' | ')
  const rows = t.rows.slice(0, MAX_SUMMARY_ROWS).map((r) => t.columns.map((c) => oneLine(r.cells[c.key] ?? '')).join(' | '))
  const more = t.rows.length > MAX_SUMMARY_ROWS ? `; ... ${t.rows.length - MAX_SUMMARY_ROWS} more rows` : ''
  return `[Table shown to the athlete: ${oneLine(t.title)}${t.subtitle ? ` (${oneLine(t.subtitle)})` : ''}. ${head}: ${rows.join('; ')}${more}]`
}

function summarizeContext(c: AnalysisContext): string {
  const runs = c.runs.map((r) => `${r.date}${r.startTime ? ' ' + r.startTime : ''}${r.distanceM ? ` ${(r.distanceM / 1000).toFixed(2)} km` : ''} = activityId ${r.activityId}`)
  const laps = c.laps.map((l) => `laps ${l.laps.join(', ')} of activityId ${l.activityId}`)
  return `[Analysis used: runs ${runs.join('; ')}${laps.length ? `; ${laps.join('; ')}` : ''}]`
}

/**
 * A stored reply as the model should read it later: every table becomes a one-line summary and
 * the context block a short note, so long replies are not cut in the middle of a table and the
 * runs and laps used stay known. Malformed blocks are dropped.
 */
export function compactForModel(content: string): string {
  return content.replace(BLOCK_RE, (_m, kind: string, json: string) => {
    if (kind === TABLE_FENCE) {
      const t = parseTableBlock(json)
      return t ? summarizeTable(t) : ''
    }
    try {
      const c = JSON.parse(json) as AnalysisContext
      return Array.isArray(c?.runs) && Array.isArray(c?.laps) ? summarizeContext(c) : ''
    } catch {
      return ''
    }
  })
}
