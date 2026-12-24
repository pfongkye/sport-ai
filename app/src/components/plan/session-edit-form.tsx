'use client'

import { useId, useState } from 'react'
import { http } from '@/lib/http'
import { Button } from '@/components/ui/button'
import { SPORT_EMOJI, formatPace } from '@/lib/utils'
import { useLocale, useT } from '@/lib/i18n/client'
import { friendlyApiError } from '@/lib/i18n/friendly-error'
import { sessionTypeLabel, sportLabel } from '@/lib/i18n/labels'
import type { PlanSessionRow } from '@/lib/plan/load-plan'
import { MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH, SESSION_SPORTS, type SessionSport } from '@/lib/plan/edit-session'
import {
  distanceAtPace,
  durationAtPace,
  kmText,
  paceFromTargets,
  parseHms,
  parseKm,
  splitHms,
  type HmsText,
} from '@/lib/plan/session-targets'
import { dayLabel } from './plan-format'

const fieldClass =
  'h-11 w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-3 text-base text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]'

interface Props {
  session: PlanSessionRow
  /** Heading the card shows now (title or sport name), used in labels. */
  typeLabel: string
  onCancel: () => void
  /** Called after the server saved the edit, with a screen-reader message. */
  onSaved: (message: string) => void
}

type Body = {
  sportType?: SessionSport
  title?: string | null
  description?: string | null
  targetDistanceM?: number | null
  targetDurationS?: number | null
  targetHrZone?: number | null
}

/**
 * Inline form to edit an upcoming session: sport, title, targets (distance, duration, heart rate
 * zone) and description. With "Keep the same pace" on, changing the distance recomputes the time
 * and changing the time recomputes the distance, at the pace the session had when the form opened
 * (or the pace of the two values once both are filled). Only changed fields are sent, so an
 * untouched title never overwrites the stored session type with its localized label.
 */
export function SessionEditForm({ session, typeLabel, onCancel, onSaved }: Props) {
  const t = useT()
  const locale = useLocale()
  const ids = { sport: useId(), title: useId(), titleHelp: useId(), desc: useId(), count: useId(), pace: useId() }

  const initialTitle = session.session_type ? typeLabel : ''
  const initialDescription = session.description ?? ''
  const initialDistance = session.target_distance_m ? kmText(session.target_distance_m) : ''
  const initialHms = splitHms(session.target_duration_s)
  const initialZone = session.target_hr_zone ? String(session.target_hr_zone) : ''

  const [sport, setSport] = useState<SessionSport>(session.sport_type)
  const [title, setTitle] = useState(initialTitle)
  const [description, setDescription] = useState(initialDescription)
  const [distance, setDistance] = useState(initialDistance)
  const [hms, setHms] = useState<HmsText>(initialHms)
  const [zone, setZone] = useState(initialZone)
  const [keepPace, setKeepPace] = useState(true)
  const [paceRef, setPaceRef] = useState<number | null>(paceFromTargets(session.target_distance_m, session.target_duration_s))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const metres = parseKm(distance)
  const seconds = parseHms(hms)
  const livePace =
    'value' in metres && 'value' in seconds ? paceFromTargets(metres.value, seconds.value) : null

  /** Once both values are valid and no pace is known yet, the pace of the two becomes the reference. */
  function anchor(d: string, h: HmsText) {
    if (!keepPace || paceRef !== null) return
    const pd = parseKm(d)
    const ph = parseHms(h)
    if ('value' in pd && 'value' in ph) {
      const p = paceFromTargets(pd.value, ph.value)
      if (p !== null) setPaceRef(p)
    }
  }

  function changeDistance(text: string) {
    setDistance(text)
    const parsed = parseKm(text)
    if (keepPace && paceRef !== null && 'value' in parsed && parsed.value !== null) {
      const next = splitHms(durationAtPace(parsed.value, paceRef))
      setHms(next)
      return
    }
    anchor(text, hms)
  }

  function changeTime(part: keyof HmsText, value: string) {
    const next = { ...hms, [part]: value }
    setHms(next)
    const parsed = parseHms(next)
    if (keepPace && paceRef !== null && 'value' in parsed && parsed.value !== null) {
      setDistance(kmText(distanceAtPace(parsed.value, paceRef)))
      return
    }
    anchor(distance, next)
  }

  function toggleKeepPace(on: boolean) {
    setKeepPace(on)
    // Turning it on again anchors to what the fields say now.
    setPaceRef(on ? livePace : null)
  }

  async function save() {
    const body: Body = {}
    if (sport !== session.sport_type) body.sportType = sport
    if (title.trim() !== initialTitle.trim()) body.title = title.trim() === '' ? null : title.trim()
    if (description.trim() !== initialDescription.trim()) {
      body.description = description.trim() === '' ? null : description.trim()
    }
    // Compare the typed text, not the numbers: "14.23" would otherwise overwrite a stored 14234 m.
    if (distance.trim() !== initialDistance) {
      if (!('value' in metres)) return setError(t('plan.editInvalidTargets'))
      body.targetDistanceM = metres.value
    }
    if (hms.h.trim() !== initialHms.h || hms.m.trim() !== initialHms.m || hms.s.trim() !== initialHms.s) {
      if (!('value' in seconds)) return setError(t('plan.editInvalidTargets'))
      body.targetDurationS = seconds.value
    }
    if (zone !== initialZone) body.targetHrZone = zone === '' ? null : Number(zone)
    if (Object.keys(body).length === 0) return setError(t('plan.editNothing'))

    setBusy(true)
    setError(null)
    try {
      const res = await http(`/api/plan/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string; sportType?: string; title?: string | null }
      if (!res.ok) {
        setError(friendlyApiError(locale, res.status, json.error, 'plan.editFailed'))
        return
      }
      const newLabel = json.title ? sessionTypeLabel(t, json.title) : sportLabel(t, json.sportType ?? sport)
      onSaved(t('plan.edited', { type: newLabel, day: dayLabel(session.scheduled_date, locale) }))
    } catch {
      setError(t('common.networkError'))
    } finally {
      setBusy(false)
    }
  }

  const showKeepPace = paceRef !== null || livePace !== null
  // No maxLength: with two digits already in the field, Chromium cut a replacing paste or fill to
  // nothing and emptied it. parseHms refuses more than 2 digits instead.
  const timeField = (part: keyof HmsText, label: string, unit: string, max: number) => (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={label}
        aria-describedby={ids.pace}
        value={hms[part]}
        placeholder={max === 23 ? '0' : '00'}
        onChange={(e) => changeTime(part, e.target.value)}
        className={`${fieldClass} min-w-0 px-2 text-center`}
      />
      <span aria-hidden className="text-xs text-[var(--muted-foreground)]">
        {unit}
      </span>
    </div>
  )

  return (
    <form
      className="space-y-3"
      aria-label={t('plan.editAria', { type: typeLabel, day: dayLabel(session.scheduled_date, locale) })}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="space-y-1">
        <label htmlFor={ids.sport} className="block text-xs font-medium text-[var(--foreground)]">
          {t('plan.editSport')}
        </label>
        <select id={ids.sport} value={sport} onChange={(e) => setSport(e.target.value as SessionSport)} className={fieldClass}>
          {SESSION_SPORTS.map((s) => (
            <option key={s} value={s}>
              {SPORT_EMOJI[s]} {sportLabel(t, s)}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <label htmlFor={ids.title} className="block text-xs font-medium text-[var(--foreground)]">
          {t('plan.editTitle')}
        </label>
        <input
          id={ids.title}
          type="text"
          value={title}
          maxLength={MAX_TITLE_LENGTH}
          placeholder={sportLabel(t, sport)}
          onChange={(e) => setTitle(e.target.value)}
          aria-describedby={ids.titleHelp}
          className={fieldClass}
        />
        <p id={ids.titleHelp} className="text-xs text-[var(--muted-foreground)]">
          {t('plan.editTitleHelp')}
        </p>
      </div>

      <fieldset className="space-y-3 rounded-md border border-[var(--border)] p-3">
        <legend className="px-1 text-xs font-semibold text-[var(--foreground)]">{t('plan.editTargets')}</legend>
        <div className="space-y-1">
          <label htmlFor={`${ids.sport}-km`} className="block text-xs font-medium text-[var(--foreground)]">
            {t('plan.editDistance')}
          </label>
          <input
            id={`${ids.sport}-km`}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={distance}
            placeholder="10"
            aria-invalid={distance.trim() !== '' && !('value' in metres) ? true : undefined}
            aria-describedby={ids.pace}
            onChange={(e) => changeDistance(e.target.value)}
            className={fieldClass}
          />
        </div>
        <div role="group" aria-labelledby={`${ids.sport}-time`} className="space-y-1">
          <p id={`${ids.sport}-time`} className="text-xs font-medium text-[var(--foreground)]">
            {t('plan.editDuration')}
          </p>
          <div className="flex gap-2">
            {timeField('h', t('plan.editHours'), 'h', 23)}
            {timeField('m', t('plan.editMinutes'), 'min', 59)}
            {timeField('s', t('plan.editSeconds'), 's', 59)}
          </div>
        </div>
        <p id={ids.pace} aria-live="polite" className="text-xs text-[var(--muted-foreground)]">
          {livePace !== null ? t('plan.editPace', { pace: formatPace(livePace) }) : t('plan.editPaceNone')}
        </p>
        {showKeepPace && (
          <label className="flex min-h-11 items-start gap-2 text-xs text-[var(--foreground)]">
            <input
              type="checkbox"
              checked={keepPace}
              onChange={(e) => toggleKeepPace(e.target.checked)}
              className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
            />
            <span>{t('plan.editKeepPace')}</span>
          </label>
        )}
        <div className="space-y-1">
          <label htmlFor={`${ids.sport}-zone`} className="block text-xs font-medium text-[var(--foreground)]">
            {t('plan.editZone')}
          </label>
          <select id={`${ids.sport}-zone`} value={zone} onChange={(e) => setZone(e.target.value)} className={fieldClass}>
            <option value="">{t('plan.editZoneNone')}</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={String(n)}>
                {t('plan.zone', { n })}
              </option>
            ))}
          </select>
        </div>
      </fieldset>

      <div className="space-y-1">
        <label htmlFor={ids.desc} className="block text-xs font-medium text-[var(--foreground)]">
          {t('plan.editDescription')}
        </label>
        <textarea
          id={ids.desc}
          rows={4}
          value={description}
          maxLength={MAX_DESCRIPTION_LENGTH}
          onChange={(e) => setDescription(e.target.value)}
          aria-describedby={ids.count}
          className="w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        />
        <p id={ids.count} className="text-xs text-[var(--muted-foreground)]">
          {t('plan.editCount', { count: description.length, max: MAX_DESCRIPTION_LENGTH })}
        </p>
      </div>

      {error && (
        <p role="alert" className="text-xs text-[var(--destructive)]">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" className="min-h-11 flex-1" disabled={busy}>
          {busy ? t('plan.editSaving') : t('plan.editSave')}
        </Button>
        <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={onCancel}>
          {t('plan.cancel')}
        </Button>
      </div>
    </form>
  )
}
