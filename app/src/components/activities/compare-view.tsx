'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { http } from '@/lib/http'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'
import { Button } from '@/components/ui/button'
import { AnalystTableView } from '@/components/chat/analyst-table'
import { SERIES_COLORS } from '@/components/chat/analyst-chart'
import { ComparePicker } from './compare-picker'
import { CompareCurves } from './compare-curves'
import type { ComparePayload } from '@/lib/activities/compare/types'

type Tab = 'summary' | 'splits' | 'laps' | 'fastest' | 'curves'
const TABS: Tab[] = ['summary', 'splits', 'laps', 'fastest', 'curves']

type State = { status: 'loading' } | { status: 'error'; notFound: boolean; key: string } | { status: 'ready'; data: ComparePayload; key: string }

/** "1 km", "1 mi", "400 m": the segment lengths offered for the fastest stretch. */
function lengthLabel(m: number): string {
  if (m === 1609) return '1 mi'
  return m >= 1000 ? `${m / 1000} km` : `${m} m`
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-xl border border-dashed border-[var(--border)] p-4 text-sm text-[var(--muted-foreground)]">{text}</p>
}

/**
 * The comparison page: a header with the runs and their colors, then tabs (summary, splits, laps,
 * fastest segment, curves). All numbers come from GET /api/activities/compare (no model is called);
 * the tables and charts are the ones the coach chat shows. The first id is the reference run.
 */
export function CompareView({ ids }: { ids: string[] }) {
  const t = useT()
  const router = useRouter()
  const [loaded, setState] = useState<State>({ status: 'loading' })
  const [tab, setTab] = useState<Tab>('summary')
  const [length, setLength] = useState<number | null>(null)
  const [editing, setEditing] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const key = ids.join(',')
  // A result for other ids (the picker changed the URL) counts as loading, so old data never shows under the new URL.
  const state: State = loaded.status !== 'loading' && loaded.key !== key ? { status: 'loading' } : loaded

  useEffect(() => {
    let cancelled = false
    http(`/api/activities/compare?ids=${encodeURIComponent(key)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        const data = (await res.json()) as ComparePayload
        if (!cancelled) setState({ status: 'ready', data, key })
      })
      .catch((e: Error) => {
        if (!cancelled) setState({ status: 'error', notFound: e.message === '404', key })
      })
    return () => {
      cancelled = true
    }
  }, [key, attempt])

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])

  const reference = ids[0]
  const header = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <Link href={`/activities/${reference}`} className="mb-1 inline-flex min-h-8 items-center gap-1 text-xs text-[var(--muted-foreground)] hover:underline">
          <ArrowLeft className="size-3.5" aria-hidden />
          {t('compare.back')}
        </Link>
        <h1 className="text-xl font-bold text-[var(--foreground)]">{t('compare.heading')}</h1>
      </div>
      <Button variant="outline" size="sm" className="shrink-0" onClick={() => setEditing(true)} data-testid="compare-edit">
        {t('compare.edit')}
      </Button>
    </div>
  )

  const picker = editing && (
    <ComparePicker
      referenceId={reference}
      initialSelected={ids.slice(1)}
      onClose={() => setEditing(false)}
      onConfirm={(others) => {
        setEditing(false)
        router.push(`/activities/compare?ids=${[reference, ...others].join(',')}`)
      }}
    />
  )

  if (state.status !== 'ready') {
    return (
      <div className="max-w-4xl space-y-4 p-4 md:p-6">
        {header}
        {state.status === 'loading' ? (
          <p role="status" className="py-8 text-center text-sm text-[var(--muted-foreground)]">
            {t('compare.loading')}
          </p>
        ) : (
          <div role="alert" className="space-y-3 rounded-xl border border-[var(--border)] p-4 text-sm">
            <p>{state.notFound ? t('compare.notFound') : t('compare.error')}</p>
            {!state.notFound && (
              <Button variant="outline" size="sm" onClick={retry}>
                {t('compare.retry')}
              </Button>
            )}
          </div>
        )}
        {picker}
      </div>
    )
  }

  const { data } = state
  const lengths = data.fastest.map((f) => f.lengthM)
  const activeLength = length != null && lengths.includes(length) ? length : (lengths[0] ?? null)
  const fastest = data.fastest.find((f) => f.lengthM === activeLength) ?? null

  return (
    <div className="max-w-4xl space-y-4 p-4 md:p-6" data-testid="compare-page">
      {header}
      <ul className="flex flex-wrap gap-1.5" aria-label={t('compare.runs')} data-testid="compare-runs">
        {data.runs.map((r, i) => (
          <li key={r.id} className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-[var(--border)] px-2.5 text-xs">
            <span aria-hidden className="size-2.5 rounded-full" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />
            <span>{r.label}</span>
            {r.isReference && <span className="text-[var(--muted-foreground)]">({t('compare.reference')})</span>}
          </li>
        ))}
      </ul>
      {data.notCompared.length > 0 && (
        <p className="text-xs text-[var(--muted-foreground)]" data-testid="compare-not-compared">
          {t('compare.notCompared', { runs: data.notCompared.map((n) => `${n.label} (${n.message})`).join(', ') })}
        </p>
      )}

      <div className="-mx-1 overflow-x-auto px-1">
        <div role="tablist" aria-label={t('compare.tabs')} className="inline-flex rounded-lg bg-[var(--muted)] p-0.5">
          {TABS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`compare-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="compare-panel"
              onClick={() => setTab(id)}
              className={cn(
                'min-h-9 whitespace-nowrap rounded-md px-3 text-xs font-medium',
                tab === id ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)]'
              )}
            >
              {t(`compare.tab.${id}`)}
            </button>
          ))}
        </div>
      </div>

      <div role="tabpanel" id="compare-panel" aria-labelledby={`compare-tab-${tab}`} className="min-w-0">
        {tab === 'summary' && <AnalystTableView table={data.summary} />}
        {tab === 'splits' && (data.splits ? <AnalystTableView table={data.splits} /> : <Empty text={t('compare.empty.splits')} />)}
        {tab === 'laps' && (data.laps ? <AnalystTableView table={data.laps} /> : <Empty text={t('compare.empty.laps')} />)}
        {tab === 'fastest' &&
          (fastest ? (
            <div>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('compare.fastest.length')}>
                <span className="text-xs text-[var(--muted-foreground)]">{t('compare.fastest.length')}</span>
                {lengths.map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={l === activeLength}
                    onClick={() => setLength(l)}
                    className={cn(
                      'min-h-8 rounded-full border px-3 text-xs',
                      l === activeLength ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)]' : 'border-[var(--border)] text-[var(--muted-foreground)]'
                    )}
                  >
                    {lengthLabel(l)}
                  </button>
                ))}
              </div>
              <AnalystTableView key={fastest.lengthM} table={fastest.table} />
            </div>
          ) : (
            <Empty text={t('compare.empty.fastest')} />
          ))}
        {tab === 'curves' && (data.curves ? <CompareCurves curves={data.curves} referenceId={reference} /> : <Empty text={t('compare.empty.curves')} />)}
      </div>
      {picker}
    </div>
  )
}
