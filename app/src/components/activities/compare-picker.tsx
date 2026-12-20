'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, X } from 'lucide-react'
import { http } from '@/lib/http'
import { cn, formatDistance, formatPace } from '@/lib/utils'
import { useLocale, useT } from '@/lib/i18n/client'
import { Button } from '@/components/ui/button'
import { MAX_COMPARE_RUNS } from '@/lib/activities/compare/types'
import type { CompareCandidate } from '@/lib/activities/compare/load'

/** The reference run takes one place, so this many other runs can be added. */
export const MAX_OTHER_RUNS = MAX_COMPARE_RUNS - 1

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; reference: CompareCandidate; candidates: CompareCandidate[]; units: 'metric' | 'imperial' }

/** Pace per mile as m:ss, from seconds per km. */
function formatPacePerMile(secPerKm: number): string {
  const s = Math.round(secPerKm * 1.609344)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} /mi`
}

/**
 * Choose the runs to compare with a reference run: similar distances first, a search on date or
 * name, at most MAX_OTHER_RUNS ticked. A dialog on desktop, a bottom sheet on a phone.
 * `onConfirm` gets the ticked ids (reference not included).
 */
export function ComparePicker({
  referenceId,
  initialSelected = [],
  onClose,
  onConfirm,
}: {
  referenceId: string
  initialSelected?: string[]
  onClose: () => void
  onConfirm: (ids: string[]) => void
}) {
  const t = useT()
  const locale = useLocale()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [selected, setSelected] = useState<string[]>(initialSelected)
  const [query, setQuery] = useState('')
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  // Callers pass inline closures: keep the latest in a ref so the effects below run once.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })
  const stableClose = useCallback(() => onCloseRef.current(), [])
  const preselected = useRef(initialSelected)

  useEffect(() => {
    let cancelled = false
    const include = preselected.current.length ? `&include=${encodeURIComponent(preselected.current.join(','))}` : ''
    http(`/api/activities/compare/candidates?activityId=${encodeURIComponent(referenceId)}${include}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        const body = (await res.json()) as { reference: CompareCandidate; candidates: CompareCandidate[]; units?: 'metric' | 'imperial' }
        if (!cancelled) setState({ status: 'ready', reference: body.reference, candidates: body.candidates, units: body.units ?? 'metric' })
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [referenceId])

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stableClose()
        return
      }
      if (e.key !== 'Tab' || !dialogRef.current) return
      // Keep Tab inside the dialog.
      const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')]
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!dialogRef.current.contains(active)) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (opener?.isConnected) opener.focus()
    }
  }, [stableClose])

  const units = state.status === 'ready' ? state.units : 'metric'
  const candidates = useMemo(() => (state.status === 'ready' ? state.candidates : []), [state])
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return candidates
    // Selected runs stay listed so a search never hides what is ticked.
    return candidates.filter((c) => selected.includes(c.id) || `${c.date} ${c.name ?? ''}`.toLowerCase().includes(q))
  }, [candidates, query, selected])
  const similar = visible.filter((c) => c.similar)
  const others = visible.filter((c) => !c.similar)
  const full = selected.length >= MAX_OTHER_RUNS

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= MAX_OTHER_RUNS ? prev : [...prev, id]))
  }

  function row(c: CompareCandidate) {
    const on = selected.includes(c.id)
    const disabled = !on && full
    const bits = [
      c.distanceM ? formatDistance(c.distanceM, units, locale) : null,
      c.avgPaceSPerKm ? (units === 'imperial' ? formatPacePerMile(c.avgPaceSPerKm) : formatPace(Math.round(c.avgPaceSPerKm))) : null,
    ].filter(Boolean)
    return (
      <li key={c.id}>
        <label
          className={cn(
            'flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm',
            on ? 'border-[var(--primary)] bg-[var(--primary)]/10' : 'border-[var(--border)]',
            disabled && 'cursor-not-allowed opacity-50'
          )}
        >
          <input type="checkbox" className="sr-only" checked={on} disabled={disabled} onChange={() => toggle(c.id)} data-testid="compare-candidate" />
          <span
            aria-hidden
            className={cn('flex size-5 shrink-0 items-center justify-center rounded border', on ? 'border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]' : 'border-[var(--border)]')}
          >
            {on && <Check className="size-3.5" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{c.name || t('compare.picker.unnamed')}</span>
            <span className="block text-xs text-[var(--muted-foreground)]">
              {c.date} {c.time}
              {bits.length > 0 && ` · ${bits.join(' · ')}`}
            </span>
          </span>
        </label>
      </li>
    )
  }

  const group = (title: string, list: CompareCandidate[]) =>
    list.length > 0 && (
      <section>
        <h3 className="px-1 pb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">{title}</h3>
        <ul className="space-y-1.5">{list.map(row)}</ul>
      </section>
    )

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('compare.picker.title')}
        data-testid="compare-picker"
        className="flex max-h-[85dvh] w-full flex-col rounded-t-2xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-xl sm:max-w-lg sm:rounded-2xl"
      >
        <div className="flex items-start gap-2 px-4 pt-4 pb-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">{t('compare.picker.title')}</h2>
            {state.status === 'ready' && (
              <p className="truncate text-xs text-[var(--muted-foreground)]">
                {t('compare.picker.reference', { run: `${state.reference.date}${state.reference.name ? ` · ${state.reference.name}` : ''}` })}
              </p>
            )}
          </div>
          <button
            ref={closeRef}
            type="button"
            aria-label={t('compare.picker.close')}
            onClick={onClose}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--muted)]"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="px-4 pb-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('compare.picker.search')}
            aria-label={t('compare.picker.search')}
            className="h-10 w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-sm"
          />
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-2" data-testid="compare-picker-list">
          {state.status === 'loading' && <p className="py-6 text-center text-sm text-[var(--muted-foreground)]">{t('compare.picker.loading')}</p>}
          {state.status === 'error' && <p role="alert" className="py-6 text-center text-sm text-[var(--destructive)]">{t('compare.picker.error')}</p>}
          {state.status === 'ready' && candidates.length === 0 && <p className="py-6 text-center text-sm text-[var(--muted-foreground)]">{t('compare.picker.empty')}</p>}
          {state.status === 'ready' && candidates.length > 0 && visible.length === 0 && (
            <p className="py-6 text-center text-sm text-[var(--muted-foreground)]">{t('compare.picker.noMatch')}</p>
          )}
          {group(t('compare.picker.similar'), similar)}
          {group(t('compare.picker.others'), others)}
        </div>
        <div className="space-y-2 border-t border-[var(--border)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <p className="text-xs text-[var(--muted-foreground)]" role="status" data-testid="compare-picker-count">
            {t('compare.picker.selected', { count: selected.length, max: MAX_OTHER_RUNS })}
            {full && `. ${t('compare.picker.limit')}`}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              {t('compare.picker.cancel')}
            </Button>
            <Button disabled={selected.length === 0} onClick={() => onConfirm(selected)} data-testid="compare-picker-go">
              {t('compare.picker.go')}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
