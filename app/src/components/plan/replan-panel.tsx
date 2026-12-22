'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { http } from '@/lib/http'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useLocale, useT } from '@/lib/i18n/client'
import { friendlyApiError } from '@/lib/i18n/friendly-error'
import type { TFunction } from '@/lib/i18n/translate'
import { sessionTypeLabel, sportLabel } from '@/lib/i18n/labels'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { PreviewChange, ReplanPreview, WeatherDayView } from '@/lib/plan/replan'
import { MAX_NOTES_LEN } from '@/lib/checkins/parse'
import { dayLabel, targetSummary } from './plan-format'

type Phase =
  | { kind: 'form' }
  | { kind: 'loading' }
  | { kind: 'preview'; preview: ReplanPreview }
  | { kind: 'error'; message: string; retry: 'preview' | 'apply'; preview?: ReplanPreview }

const FORM_LABEL_KEY: Record<ReplanPreview['form']['label'], DictKey> = {
  Fresh: 'replan.formLabel.fresh',
  Optimal: 'replan.formLabel.optimal',
  Tired: 'replan.formLabel.tired',
  'Very Fatigued': 'replan.formLabel.veryFatigued',
}

const SCORES = [1, 2, 3, 4, 5] as const
type Score = (typeof SCORES)[number]

const FIELDS: { id: 'mood' | 'energy' | 'soreness'; label: DictKey; hint: DictKey }[] = [
  { id: 'mood', label: 'replan.form.mood', hint: 'replan.form.moodHint' },
  { id: 'energy', label: 'replan.form.energy', hint: 'replan.form.energyHint' },
  { id: 'soreness', label: 'replan.form.soreness', hint: 'replan.form.sorenessHint' },
]

function ScorePicker({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  id: string
  label: string
  hint: string
  value: Score | null
  onChange: (v: Score | null) => void
}) {
  return (
    <fieldset className="space-y-1" data-testid={`replan-${id}`}>
      <legend className="text-sm font-medium text-[var(--foreground)]">{label}</legend>
      <div className="flex gap-2" role="radiogroup" aria-label={label}>
        {SCORES.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            className={cn(
              'min-h-11 min-w-11 flex-1 rounded-md border text-sm font-medium',
              value === n
                ? 'border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                : 'border-[var(--border)] text-[var(--foreground)]'
            )}
            onClick={() => onChange(value === n ? null : n)}
          >
            {n}
          </button>
        ))}
      </div>
      <p className="text-xs text-[var(--muted-foreground)]">{hint}</p>
    </fieldset>
  )
}

/** Indicative forecast of a day as a small chip. Never presented as certain. */
function WeatherChip({ day, t }: { day: WeatherDayView; t: TFunction }) {
  if (!day.known || day.tminC == null || day.tmaxC == null) return null
  return (
    <p
      data-testid="replan-weather"
      className="w-fit max-w-full rounded-full border border-[var(--border)] px-2 py-1 text-xs break-words text-[var(--muted-foreground)]"
    >
      {t('replan.weatherChip', {
        min: Math.round(day.tminC),
        max: Math.round(day.tmaxC),
        rain: Math.round(day.precipProbPct ?? 0),
        wind: Math.round(day.windKph ?? 0),
      })}{' '}
      <span className="italic">({t('replan.weatherTag')})</span>
    </p>
  )
}

function ChangeRow({
  change,
  checked,
  onToggle,
  t,
  locale,
}: {
  change: PreviewChange
  checked: boolean
  onToggle: () => void
  t: TFunction
  locale: 'en' | 'fr'
}) {
  const title = change.before.sessionType
    ? sessionTypeLabel(t, change.before.sessionType)
    : sportLabel(t, change.before.sport)
  const toTargets = (v: PreviewChange['before']) =>
    targetSummary(
      { target_distance_m: v.distanceM, target_duration_s: v.durationS, target_hr_zone: v.hrZone },
      locale
    )
  const before = toTargets(change.before)
  const after = toTargets(change.after)
  const bad = change.weather && change.weather.known && !change.weather.runnable
  return (
    <li
      className="min-w-0 space-y-2 rounded-lg border border-[var(--border)] p-3"
      data-testid="replan-change"
    >
      <label className="flex min-h-11 cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5 shrink-0"
          checked={checked}
          onChange={onToggle}
          aria-label={t('replan.preview.select', {
            day: `${dayLabel(change.fromDate, locale)} ${title}`,
          })}
        />
        <span className="min-w-0 space-y-1">
          <span className="block text-sm font-semibold break-words text-[var(--foreground)]">
            {t(`replan.change.${change.change}` as DictKey)} · {title}
          </span>
          <span className="block text-xs text-[var(--muted-foreground)]">
            {change.change === 'move'
              ? t('replan.fromTo', {
                  from: dayLabel(change.fromDate, locale),
                  to: dayLabel(change.toDate, locale),
                })
              : dayLabel(change.fromDate, locale)}
          </span>
          {(change.change === 'shorten' || change.change === 'swap_to_easy') && (
            <span className="block text-xs text-[var(--muted-foreground)]">
              {t('replan.fromTo', { from: before, to: after })}
            </span>
          )}
        </span>
      </label>
      {change.reason && (
        <p className="text-sm break-words text-[var(--foreground)]">{change.reason}</p>
      )}
      {change.weather && <WeatherChip day={change.weather} t={t} />}
      {bad && change.weather && (
        <p className="text-xs text-[var(--destructive)]">
          {t('replan.weatherBad', {
            reasons: change.weather.reasons
              .map((r) => t(`replan.weather.${r}` as DictKey))
              .join(', '),
          })}
        </p>
      )}
    </li>
  )
}

/**
 * "Replan this week": explicit action only (never suggested automatically). Form (optional mood,
 * energy, soreness, note) -> preview of proposed changes with reasons and indicative weather ->
 * the athlete ticks what to apply. Nothing changes until Apply.
 */
export function ReplanPanel({
  weekStart,
  onDone,
}: {
  weekStart: string
  onDone: (message: string) => void
}) {
  const t = useT()
  const locale = useLocale()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<Phase>({ kind: 'form' })
  const [mood, setMood] = useState<Score | null>(null)
  const [energy, setEnergy] = useState<Score | null>(null)
  const [soreness, setSoreness] = useState<Score | null>(null)
  const [notes, setNotes] = useState('')
  const [formError, setFormError] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [applying, setApplying] = useState(false)
  // Weekly recommendation stored by the scheduled run (never applied automatically).
  const [weekly, setWeekly] = useState<ReplanPreview | null>(null)
  const values = { mood, energy, soreness }
  const setters = { mood: setMood, energy: setEnergy, soreness: setSoreness }

  useEffect(() => {
    let cancelled = false
    http('/api/plan/replan/recommendation')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          json: { run?: { weekStart: string; preview: ReplanPreview; seen: boolean } | null } | null
        ) => {
          const run = json?.run
          if (cancelled || !run || run.seen || run.weekStart !== weekStart) return
          if (!Array.isArray(run.preview?.changes) || run.preview.changes.length === 0) return
          setWeekly(run.preview)
        }
      )
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [weekStart])

  function reviewWeekly(p: ReplanPreview) {
    setWeekly(null)
    setPicked(new Set(p.changes.map((c) => c.sessionId)))
    setPhase({ kind: 'preview', preview: p })
    setOpen(true)
    // Fire and forget: the banner must not come back on the next visit.
    http('/api/plan/replan/recommendation', { method: 'POST' }).catch(() => {})
  }

  function reset() {
    setOpen(false)
    setPhase({ kind: 'form' })
    setFormError('')
    setApplying(false)
  }

  async function preview(e?: React.FormEvent) {
    e?.preventDefault()
    const given = [mood, energy, soreness].filter((v) => v !== null).length
    if (given !== 0 && given !== 3) {
      setFormError(t('replan.form.allThree'))
      return
    }
    setFormError('')
    setPhase({ kind: 'loading' })
    try {
      const res = await http('/api/plan/replan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weekStart,
          ...(given === 3 ? { mood, energy, soreness } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      })
      const json = (await res.json().catch(() => ({}))) as Partial<ReplanPreview> & {
        error?: string
      }
      if (!res.ok || !Array.isArray(json.changes)) {
        setPhase({
          kind: 'error',
          message: friendlyApiError(locale, res.status, json.error, 'replan.error'),
          retry: 'preview',
        })
        return
      }
      const p = json as ReplanPreview
      setPicked(new Set(p.changes.map((c) => c.sessionId)))
      setPhase({ kind: 'preview', preview: p })
    } catch {
      setPhase({
        kind: 'error',
        message: friendlyApiError(locale, null, undefined, 'replan.error'),
        retry: 'preview',
      })
    }
  }

  async function apply(p: ReplanPreview) {
    const chosen = p.changes.filter((c) => picked.has(c.sessionId))
    if (!chosen.length) return
    setApplying(true)
    try {
      const res = await http('/api/plan/replan/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weekStart: p.weekStart,
          changes: chosen.map((c) => ({
            sessionId: c.sessionId,
            change: c.change,
            newDate: c.change === 'move' ? c.toDate : null,
            targetDistanceM: c.change === 'shorten' ? c.after.distanceM : null,
            targetDurationS: c.change === 'shorten' ? c.after.durationS : null,
            reason: c.reason,
          })),
        }),
      })
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        applied?: unknown[]
        rejected?: unknown[]
      }
      if (!res.ok) {
        setPhase({
          kind: 'error',
          message: friendlyApiError(locale, res.status, json.error, 'replan.applyFailed'),
          retry: 'apply',
          preview: p,
        })
        setApplying(false)
        return
      }
      const applied = json.applied?.length ?? 0
      const skipped = json.rejected?.length ?? 0
      onDone(
        skipped
          ? t('replan.appliedPartial', { applied, skipped })
          : t('replan.applied', { count: applied })
      )
      reset()
      router.refresh()
    } catch {
      setPhase({
        kind: 'error',
        message: friendlyApiError(locale, null, undefined, 'replan.applyFailed'),
        retry: 'apply',
        preview: p,
      })
      setApplying(false)
    }
  }

  if (!open) {
    return (
      <div className="space-y-3">
        {weekly && (
          <div
            role="status"
            data-testid="weekly-recommendation"
            className="space-y-2 rounded-lg border border-[var(--primary)] p-3"
          >
            <p className="text-sm font-semibold text-[var(--foreground)]">
              {t('replan.weekly.ready')}
            </p>
            <p className="text-xs text-[var(--muted-foreground)]">
              {t('replan.weekly.hint', { count: weekly.changes.length })}
            </p>
            <Button
              type="button"
              className="min-h-11 w-full sm:w-auto"
              onClick={() => reviewWeekly(weekly)}
            >
              {t('replan.weekly.review')}
            </Button>
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full sm:w-auto"
          onClick={() => setOpen(true)}
        >
          {t('replan.button')}
        </Button>
      </div>
    )
  }

  return (
    <section
      aria-label={t('replan.title')}
      data-testid="replan-panel"
      className="space-y-4 rounded-lg border border-[var(--border)] p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-base font-semibold text-[var(--foreground)]">{t('replan.title')}</h3>
        <Button type="button" variant="outline" className="min-h-11" onClick={reset}>
          {t('replan.cancel')}
        </Button>
      </div>

      {phase.kind === 'form' && (
        <form onSubmit={preview} className="space-y-4">
          <p className="text-sm text-[var(--muted-foreground)]">{t('replan.intro')}</p>
          <p className="text-xs text-[var(--muted-foreground)]">{t('replan.form.optional')}</p>
          {FIELDS.map((f) => (
            <ScorePicker
              key={f.id}
              id={f.id}
              label={t(f.label)}
              hint={t(f.hint)}
              value={values[f.id]}
              onChange={setters[f.id]}
            />
          ))}
          <div className="space-y-1">
            <label htmlFor="replan-notes" className="text-sm font-medium text-[var(--foreground)]">
              {t('replan.form.notes')}
            </label>
            <textarea
              id="replan-notes"
              value={notes}
              maxLength={MAX_NOTES_LEN}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t('replan.form.notesPlaceholder')}
              rows={2}
              className="w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-2 text-base text-[var(--foreground)]"
            />
          </div>
          {formError && (
            <p role="alert" className="text-sm text-[var(--destructive)]">
              {formError}
            </p>
          )}
          <Button type="submit" className="min-h-11 w-full sm:w-auto">
            {t('replan.submit')}
          </Button>
        </form>
      )}

      {phase.kind === 'loading' && (
        <p role="status" className="text-sm text-[var(--muted-foreground)]">
          {t('replan.loading')}
        </p>
      )}

      {phase.kind === 'error' && (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-[var(--destructive)]">
            {phase.message}
          </p>
          <Button
            type="button"
            className="min-h-11"
            onClick={() =>
              phase.retry === 'apply' && phase.preview ? apply(phase.preview) : preview()
            }
          >
            {t('replan.retry')}
          </Button>
        </div>
      )}

      {phase.kind === 'preview' && (
        <PreviewBody
          preview={phase.preview}
          picked={picked}
          applying={applying}
          onToggle={(id) =>
            setPicked((prev) => {
              const next = new Set(prev)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              return next
            })
          }
          onApply={() => apply(phase.preview)}
          onCancel={reset}
          t={t}
          locale={locale}
        />
      )}
    </section>
  )
}

function PreviewBody({
  preview,
  picked,
  applying,
  onToggle,
  onApply,
  onCancel,
  t,
  locale,
}: {
  preview: ReplanPreview
  picked: Set<string>
  applying: boolean
  onToggle: (id: string) => void
  onApply: () => void
  onCancel: () => void
  t: TFunction
  locale: 'en' | 'fr'
}) {
  const count = preview.changes.filter((c) => picked.has(c.sessionId)).length
  return (
    <div className="space-y-3">
      <p className="text-xs text-[var(--muted-foreground)]" data-testid="replan-range">
        {t('replan.preview.range', {
          from: dayLabel(preview.fromDate, locale),
          to: dayLabel(preview.weekEnd, locale),
        })}
      </p>
      <p className="text-sm break-words text-[var(--foreground)]">{preview.summary}</p>
      <p className="text-xs text-[var(--muted-foreground)]">
        {t('replan.preview.form', {
          label: t(FORM_LABEL_KEY[preview.form.label]),
          score: preview.form.score,
        })}
      </p>
      {!preview.habits.reliable && (
        <p className="text-xs text-[var(--muted-foreground)]" data-testid="replan-habits-note">
          {t('replan.preview.habitsNotReliable')}
        </p>
      )}
      {preview.source === 'fallback' && (
        <p className="text-xs text-[var(--muted-foreground)]">{t('replan.preview.fallback')}</p>
      )}
      <p className="text-xs text-[var(--muted-foreground)]">
        {preview.weather.available
          ? t('replan.preview.weatherNote')
          : t('replan.preview.noWeather')}
      </p>

      {preview.changes.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]" data-testid="replan-empty">
          {t('replan.preview.none')}
        </p>
      ) : (
        <>
          <h4 className="text-sm font-semibold text-[var(--foreground)]">
            {t('replan.preview.title')}
          </h4>
          <ul className="space-y-2">
            {preview.changes.map((c) => (
              <ChangeRow
                key={c.sessionId}
                change={c}
                checked={picked.has(c.sessionId)}
                onToggle={() => onToggle(c.sessionId)}
                t={t}
                locale={locale}
              />
            ))}
          </ul>
        </>
      )}
      {preview.rejected.length > 0 && (
        <p className="text-xs text-[var(--muted-foreground)]">
          {t('replan.preview.rejected', { count: preview.rejected.length })}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        {preview.changes.length > 0 && (
          <Button
            type="button"
            className="min-h-11"
            disabled={applying || count === 0}
            onClick={onApply}
          >
            {applying
              ? t('replan.applying')
              : count === 1
                ? t('replan.applyOne')
                : t('replan.apply', { count })}
          </Button>
        )}
        <Button type="button" variant="outline" className="min-h-11" onClick={onCancel}>
          {t('replan.cancel')}
        </Button>
      </div>
    </div>
  )
}
