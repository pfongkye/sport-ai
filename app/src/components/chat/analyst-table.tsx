'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'
import { asAnalystChart, type AnalystTable, type TableRowKind } from '@/lib/ai/analyst/table-block'
import { AnalystChartView } from './analyst-chart'

const ROW_STYLES: Record<TableRowKind, string> = {
  normal: '',
  work: 'font-medium',
  rest: 'text-[var(--muted-foreground)] italic bg-[var(--background)]/40',
  set: 'bg-[var(--primary)]/10 text-[var(--primary)] font-semibold',
  summary: 'border-t-2 border-[var(--border)] font-semibold',
}

/**
 * A table the analyst agent produced (see lib/ai/analyst/table-block.ts). Every cell is a
 * display string the server formatted, so this component only lays them out.
 * Wide tables scroll sideways inside the message bubble instead of stretching the page.
 * A comparison with a valid chart shows the chart first and the table one tap away; an invalid
 * or missing chart shows the table only.
 */
export function AnalystTableView({ table }: { table: AnalystTable }) {
  const t = useT()
  const chart = asAnalystChart(table.chart)
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const showChart = chart != null && view === 'chart'
  const span = table.columns.length
  return (
    <figure
      className="my-2 rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] overflow-hidden"
      data-testid="analyst-table"
    >
      <figcaption className="flex items-start gap-2 px-3 pt-2.5 pb-1.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-tight">{table.title}</p>
          {table.subtitle && <p className="text-xs text-[var(--muted-foreground)] mt-0.5">{table.subtitle}</p>}
        </div>
        {chart && (
          <div className="inline-flex shrink-0 rounded-lg bg-[var(--muted)] p-0.5">
            {(['chart', 'table'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={cn(
                  'min-h-8 rounded-md px-2.5 text-xs font-medium',
                  view === v ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)]'
                )}
              >
                {t(v === 'chart' ? 'analyst.chart.showChart' : 'analyst.chart.showTable')}
              </button>
            ))}
          </div>
        )}
      </figcaption>
      {showChart ? <AnalystChartView chart={chart} title={table.title} /> : (
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums border-collapse">
          <thead>
            <tr className="text-[var(--muted-foreground)]">
              {table.columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(
                    'px-1.5 py-1.5 font-medium whitespace-pre border-b border-[var(--border)] align-bottom',
                    c.align === 'right' ? 'text-right' : 'text-left'
                  )}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) =>
              row.kind === 'set' ? (
                <tr key={i} className={ROW_STYLES.set}>
                  <th scope="colgroup" colSpan={span} className="px-2.5 py-1 text-left">
                    {row.cells[table.columns[0].key]}
                  </th>
                </tr>
              ) : (
                <tr key={i} className={cn('border-b border-[var(--border)]/60 last:border-b-0', ROW_STYLES[row.kind])}>
                  {table.columns.map((c) => (
                    <td
                      key={c.key}
                      className={cn(
                        'px-1.5 py-1.5 whitespace-nowrap',
                        c.align === 'right' ? 'text-right' : 'text-left'
                      )}
                    >
                      {row.cells[c.key] ?? ''}
                    </td>
                  ))}
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>
      )}
      {table.footnotes && table.footnotes.length > 0 && (
        <div className="px-3 py-2 space-y-0.5 text-[11px] leading-snug text-[var(--muted-foreground)] border-t border-[var(--border)]">
          {table.footnotes.map((n, i) => (
            <div key={i}>{n}</div>
          ))}
        </div>
      )}
    </figure>
  )
}
