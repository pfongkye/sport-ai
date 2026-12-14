'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'
import { asAnalystChart, type AnalystChart, type AnalystTable, type TableRowKind } from '@/lib/ai/analyst/table-block'
import { fullscreenBoxStyle } from '@/lib/ai/analyst/fullscreen-layout'
import { AnalystChartView } from './analyst-chart'
import { useAnalystFullscreen } from './use-analyst-fullscreen'

const ROW_STYLES: Record<TableRowKind, string> = {
  normal: '',
  work: 'font-medium',
  rest: 'text-[var(--muted-foreground)] italic bg-[var(--background)]/40',
  set: 'bg-[var(--primary)]/10 text-[var(--primary)] font-semibold',
  summary: 'border-t-2 border-[var(--border)] font-semibold',
}

type View = 'chart' | 'table'

function ViewToggle({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const t = useT()
  return (
    <div className="inline-flex shrink-0 rounded-lg bg-[var(--muted)] p-0.5">
      {(['chart', 'table'] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => onChange(v)}
          className={cn(
            'min-h-8 rounded-md px-2.5 text-xs font-medium',
            view === v ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)]'
          )}
        >
          {t(v === 'chart' ? 'analyst.chart.showChart' : 'analyst.chart.showTable')}
        </button>
      ))}
    </div>
  )
}

/** In full screen the header row and the first column stay in view while the table scrolls both ways. */
function TableGrid({ table, fullscreen = false }: { table: AnalystTable; fullscreen?: boolean }) {
  const span = table.columns.length
  const sticky = (col: number, head: boolean) =>
    fullscreen
      ? cn(head && 'sticky top-0 bg-[var(--card)]', col === 0 && 'sticky left-0 bg-[var(--card)]', head && col === 0 ? 'z-20' : (head || col === 0) && 'z-10')
      : ''
  return (
    <table className="w-full text-xs tabular-nums border-collapse">
      <thead>
        <tr className="text-[var(--muted-foreground)]">
          {table.columns.map((c, ci) => (
            <th
              key={c.key}
              scope="col"
              className={cn(
                'px-1.5 py-1.5 font-medium whitespace-pre border-b border-[var(--border)] align-bottom',
                c.align === 'right' ? 'text-right' : 'text-left',
                sticky(ci, true)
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
              {table.columns.map((c, ci) => (
                <td
                  key={c.key}
                  className={cn('px-1.5 py-1.5 whitespace-nowrap', c.align === 'right' ? 'text-right' : 'text-left', sticky(ci, false))}
                >
                  {row.cells[c.key] ?? ''}
                </td>
              ))}
            </tr>
          )
        )}
      </tbody>
    </table>
  )
}

function Footnotes({ table }: { table: AnalystTable }) {
  if (!table.footnotes || table.footnotes.length === 0) return null
  return (
    <div className="px-3 py-2 space-y-0.5 text-[11px] leading-snug text-[var(--muted-foreground)] border-t border-[var(--border)]">
      {table.footnotes.map((n, i) => (
        <div key={i}>{n}</div>
      ))}
    </div>
  )
}

/**
 * A table the analyst agent produced (see lib/ai/analyst/table-block.ts). Every cell is a
 * display string the server formatted, so this component only lays them out.
 * Wide tables scroll sideways inside the message bubble instead of stretching the page.
 * A comparison with a valid chart shows the chart first and the table one tap away; an invalid
 * or missing chart shows the table only. A button opens the chart or table full screen, in
 * landscape (see use-analyst-fullscreen.ts).
 */
export function AnalystTableView({ table }: { table: AnalystTable }) {
  const t = useT()
  const chart = asAnalystChart(table.chart)
  const [view, setView] = useState<View>('chart')
  const { open, openFs, closeFs, onKeyDown, triggerRef, closeRef, dialogRef, rotated } = useAnalystFullscreen()
  const showChart = chart != null && view === 'chart'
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
        {chart && <ViewToggle view={view} onChange={setView} />}
        <button
          ref={triggerRef}
          type="button"
          aria-label={t('analyst.chart.fullscreen')}
          title={t('analyst.chart.fullscreen')}
          data-testid="analyst-fullscreen-open"
          onClick={openFs}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--muted)] text-[var(--muted-foreground)]"
        >
          <Maximize2 className="size-4" aria-hidden />
        </button>
      </figcaption>
      {/* Only one copy of the content is mounted: the overlay's while it is open. */}
      {open ? null : showChart ? (
        <AnalystChartView chart={chart} title={table.title} />
      ) : (
        <div className="overflow-x-auto">
          <TableGrid table={table} />
        </div>
      )}
      {!open && <Footnotes table={table} />}
      {open &&
        createPortal(
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={t('analyst.chart.fullscreenLabel', { title: table.title })}
            data-testid="analyst-fullscreen"
            data-rotated={rotated ? 'true' : 'false'}
            onKeyDown={onKeyDown}
            className="fixed inset-0 z-[100] overflow-hidden bg-[var(--card)] text-[var(--foreground)]"
          >
            <div style={fullscreenBoxStyle(rotated)} className="flex flex-col bg-[var(--card)]" data-testid="analyst-fullscreen-box">
              <div className="flex items-start gap-2 px-3 pt-2 pb-1">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-tight">{table.title}</p>
                  {table.subtitle && <p className="text-xs text-[var(--muted-foreground)] mt-0.5">{table.subtitle}</p>}
                </div>
                {chart && <ViewToggle view={view} onChange={setView} />}
                <button
                  ref={closeRef}
                  type="button"
                  aria-label={t('analyst.chart.closeFullscreen')}
                  title={t('analyst.chart.closeFullscreen')}
                  data-testid="analyst-fullscreen-close"
                  onClick={closeFs}
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--muted)]"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
              <div className="min-h-0 flex-1">
                {showChart ? (
                  <AnalystChartView chart={chart as AnalystChart} title={table.title} fill rotated={rotated} />
                ) : (
                  <div className="h-full overflow-auto" data-testid="analyst-fullscreen-scroll">
                    <TableGrid table={table} fullscreen />
                  </div>
                )}
              </div>
              <Footnotes table={table} />
            </div>
          </div>,
          document.body
        )}
    </figure>
  )
}
