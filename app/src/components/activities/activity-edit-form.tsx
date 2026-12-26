'use client'

import { useId, useState } from 'react'
import { http } from '@/lib/http'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useLocale, useT } from '@/lib/i18n/client'
import { friendlyApiError, friendlyNetworkError } from '@/lib/i18n/friendly-error'
import { sportLabel } from '@/lib/i18n/labels'
import { ACTIVITY_TITLE_MAX } from '@/lib/activities/title'
import { formatLocalDateTime, normalizeStartedAt } from '@/lib/activities/started-at'
import type { Activity } from '@/types/database'

const SPORTS = ['run', 'football', 'gym', 'cycle', 'other'] as const
const NOTES_MAX = 4_000

const fieldClass =
  'h-11 w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-3 text-base text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]'

interface Props {
  activity: Activity
  /** Athlete's IANA zone: the date and time fields read and write in it, like the header. */
  timeZone?: string
  onCancel: () => void
  /** Called after the server saved the edit. */
  onSaved: () => void
}

const numText = (v: number | null, digits?: number) =>
  v == null ? '' : String(digits == null ? v : +v.toFixed(digits))

/** Text field value to a number; null when blank, NaN when not a number. */
function toNumber(s: string): number | null {
  const v = s.trim().replace(',', '.')
  if (v === '') return null
  return Number(v)
}

/**
 * Inline form to edit one activity: title, description, sport, date and time, RPE, and (manual
 * entries only) duration, distance, heart rate and calories. Imported activities keep the values the
 * device recorded. Only changed fields are sent, so saving never rewrites an untouched, rounded value.
 */
export function ActivityEditForm({ activity, timeZone, onCancel, onSaved }: Props) {
  const t = useT()
  const locale = useLocale()
  const ids = { title: useId(), notes: useId(), count: useId() }
  const manual = activity.source === 'manual'

  const [initialDate, initialTime] = formatLocalDateTime(activity.started_at, timeZone).split(' ')
  const initial = {
    title: activity.title ?? '',
    notes: activity.notes ?? '',
    sport: activity.sport_type as string,
    date: initialDate,
    time: initialTime,
    rpe: numText(activity.rpe),
    durationMin: numText(activity.duration_s != null ? activity.duration_s / 60 : null, 2),
    distanceKm: numText(activity.distance_m != null ? activity.distance_m / 1000 : null, 3),
    avgHr: numText(activity.avg_hr_bpm),
    maxHr: numText(activity.max_hr_bpm),
    calories: numText(activity.calories_kcal),
  }
  const [form, setForm] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const body: Record<string, unknown> = {}

    if (form.title !== initial.title) body.title = form.title.trim() || null
    if (form.notes !== initial.notes) body.notes = form.notes.trim() || null
    if (form.sport !== initial.sport) body.sport_type = form.sport
    if (form.date !== initial.date || form.time !== initial.time) {
      const startedAt = form.date && form.time ? normalizeStartedAt(`${form.date}T${form.time}`, timeZone) : null
      if (!startedAt) {
        setError(t('actEdit.dateRequired'))
        return
      }
      body.started_at = startedAt
    }

    // Numeric fields: [form key, body key, scale to the stored unit, rounded to a whole number]
    const numeric: [keyof typeof form, string, number, boolean][] = [['rpe', 'rpe', 1, false]]
    if (manual) {
      numeric.push(
        ['durationMin', 'duration_s', 60, true],
        ['distanceKm', 'distance_m', 1000, true],
        ['avgHr', 'avg_hr_bpm', 1, true],
        ['maxHr', 'max_hr_bpm', 1, true],
        ['calories', 'calories_kcal', 1, true]
      )
    }
    for (const [key, field, scale, whole] of numeric) {
      if (form[key] === initial[key]) continue
      const n = toNumber(form[key])
      if (n !== null && !Number.isFinite(n)) {
        setError(t('actEdit.numberInvalid'))
        return
      }
      body[field] = n === null ? null : whole ? Math.round(n * scale) : n
    }

    if (Object.keys(body).length === 0) {
      onCancel()
      return
    }

    setBusy(true)
    setError(null)
    try {
      const res = await http(`/api/activities/${activity.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string }
        setError(friendlyApiError(locale, res.status, json.error, 'actEdit.failed'))
        return
      }
      onSaved()
    } catch {
      setError(friendlyNetworkError(locale))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardContent className="pt-6">
        <form onSubmit={submit} className="space-y-4" aria-label={t('actEdit.heading')} data-testid="activity-edit-form">
          <div className="space-y-1">
            <label htmlFor={ids.title} className="text-sm font-medium">
              {t('actEdit.title')}
            </label>
            <input
              id={ids.title}
              className={fieldClass}
              type="text"
              value={form.title}
              maxLength={ACTIVITY_TITLE_MAX}
              placeholder={t('actEdit.titlePlaceholder')}
              onChange={(e) => set({ title: e.target.value })}
            />
            <p className="text-xs text-[var(--muted-foreground)]">{t('actEdit.titleHelp')}</p>
          </div>

          <div className="space-y-1">
            <label htmlFor={ids.notes} className="text-sm font-medium">
              {t('actEdit.description')}
            </label>
            <textarea
              id={ids.notes}
              className={`${fieldClass} h-auto min-h-28 py-2`}
              rows={4}
              value={form.notes}
              maxLength={NOTES_MAX}
              aria-describedby={ids.count}
              onChange={(e) => set({ notes: e.target.value })}
            />
            <p id={ids.count} className="text-xs text-[var(--muted-foreground)]">
              {t('actEdit.count', { count: form.notes.length, max: NOTES_MAX })}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('addAct.sport')}>
              {(id) => (
                <select id={id} className={fieldClass} value={form.sport} onChange={(e) => set({ sport: e.target.value })}>
                  {SPORTS.map((s) => (
                    <option key={s} value={s}>
                      {sportLabel(t, s)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t('addAct.rpe')}>
              {(id) => (
                <input id={id} className={fieldClass} type="number" inputMode="decimal" min={1} max={10} step="0.5" value={form.rpe} onChange={(e) => set({ rpe: e.target.value })} />
              )}
            </Field>
            <Field label={t('addAct.date')}>
              {(id) => <input id={id} className={fieldClass} type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />}
            </Field>
            <Field label={t('addAct.time')}>
              {(id) => <input id={id} className={fieldClass} type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} />}
            </Field>
            {manual && (
              <>
                <Field label={t('addAct.durationMin')}>
                  {(id) => (
                    <input id={id} className={fieldClass} type="text" inputMode="decimal" value={form.durationMin} onChange={(e) => set({ durationMin: e.target.value })} />
                  )}
                </Field>
                <Field label={t('addAct.distanceKm')}>
                  {(id) => (
                    <input id={id} className={fieldClass} type="text" inputMode="decimal" value={form.distanceKm} onChange={(e) => set({ distanceKm: e.target.value })} />
                  )}
                </Field>
                <Field label={t('addAct.avgHr')}>
                  {(id) => <input id={id} className={fieldClass} type="text" inputMode="numeric" value={form.avgHr} onChange={(e) => set({ avgHr: e.target.value })} />}
                </Field>
                <Field label={t('actEdit.maxHr')}>
                  {(id) => <input id={id} className={fieldClass} type="text" inputMode="numeric" value={form.maxHr} onChange={(e) => set({ maxHr: e.target.value })} />}
                </Field>
                <Field label={t('actEdit.calories')}>
                  {(id) => (
                    <input id={id} className={fieldClass} type="text" inputMode="numeric" value={form.calories} onChange={(e) => set({ calories: e.target.value })} />
                  )}
                </Field>
              </>
            )}
          </div>
          {!manual && <p className="text-xs text-[var(--muted-foreground)]">{t('actEdit.importedHelp')}</p>}

          {error && (
            <p role="alert" className="text-xs text-[var(--destructive)]">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" className="min-h-11 flex-1" disabled={busy}>
              {busy ? t('actEdit.saving') : t('actEdit.save')}
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={onCancel}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id)}
    </div>
  )
}
