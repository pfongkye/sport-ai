import { cn } from '@/lib/utils'
import type { AnalystTable, TableRowKind } from '@/lib/ai/analyst/table-block'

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
 */
export function AnalystTableView({ table }: { table: AnalystTable }) {
  const span = table.columns.length
  return (
    <figure
      className="my-2 rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] overflow-hidden"
      data-testid="analyst-table"
    >
      <figcaption className="px-3 pt-2.5 pb-1.5">
        <p className="text-sm font-semibold leading-tight">{table.title}</p>
        {table.subtitle && <p className="text-xs text-[var(--muted-foreground)] mt-0.5">{table.subtitle}</p>}
      </figcaption>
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
