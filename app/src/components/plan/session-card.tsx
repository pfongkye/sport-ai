'use client'

import { useId, useState } from 'react'
import Link from 'next/link'
import { http } from '@/lib/http'
import { isEditableUpcoming } from '@/lib/plan/session-guard'
import { isDeletable } from '@/lib/plan/delete-session'
import { MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH, SESSION_SPORTS, type SessionSport } from '@/lib/plan/edit-session'
import type { PlanSessionRow } from '@/lib/plan/load-plan'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SPORT_EMOJI } from '@/lib/utils'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import { useLocale, useT } from '@/lib/i18n/client'
import { friendlyApiError } from '@/lib/i18n/friendly-error'
import { sessionTypeLabel, sportLabel } from '@/lib/i18n/labels'
import { completionPercent, dayLabel, targetSummary } from './plan-format'
import { CompletionRing } from './completion-ring'

const STATUS_KEY: Record<PlanSessionRow['status'], DictKey> = {
  pending: 'plan.status.pending',
  completed: 'plan.status.completed',
  skipped: 'plan.status.skipped',
  modified: 'plan.status.modified',
}

const STATUS_VARIANT: Record<PlanSessionRow['status'], 'secondary' | 'success' | 'warning' | 'info'> = {
  pending: 'secondary',
  completed: 'success',
  skipped: 'warning',
  modified: 'info',
}

interface Props {
  session: PlanSessionRow
  today: string
  /** Earliest / latest date a session may be moved to (plan window, clamped to today). */
  minDate: string
  maxDate: string
  /** Called after a successful move with a screen-reader message. */
  onMoved: (message: string) => void
  /** Called after a successful delete with a screen-reader message. */
  onDeleted: (message: string) => void
  /** Called after a successful edit (title, description or sport) with a screen-reader message. */
  onEdited: (message: string) => void
}

/**
 * One planned session. Future, editable sessions (pending or moved) get visible "Edit" and "Move" buttons
 * (44px targets, never hover-only: gotcha #23): Edit opens an inline form for sport, title and
 * description, Move opens an inline date picker.
 * Past/completed/skipped sessions show no control. The server re-checks
 * the guard on PATCH (Req 2a.4); this check only decides whether to show the UI.
 */
export function SessionCard({ session, today, minDate, maxDate, onMoved, onDeleted, onEdited }: Props) {
  const t = useT()
  const locale = useLocale()
  const inputId = useId()
  const errorId = useId()
  const sportId = useId()
  const titleId = useId()
  const titleHelpId = useId()
  const descId = useId()
  const descCountId = useId()
  const editErrorId = useId()
  const [moving, setMoving] = useState(false)
  const [date, setDate] = useState(session.scheduled_date)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canMove = isEditableUpcoming(session, today)
  const [editing, setEditing] = useState(false)
  const [editSport, setEditSport] = useState<SessionSport>(session.sport_type)
  const [editTitle, setEditTitle] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editBusy, setEditBusy] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const canDelete = isDeletable(session)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deleteErrId = useId()
  const percent = session.status === 'completed' ? completionPercent(session) : null
  const badge = {
    label: percent === null ? t(STATUS_KEY[session.status]) : t('plan.status.completedPercent', { percent }),
    variant: STATUS_VARIANT[session.status],
  }
  const typeLabel = session.session_type
    ? sessionTypeLabel(t, session.session_type)
    : sportLabel(t, session.sport_type)
  const targets = targetSummary(session, locale)
  // The title field starts with what the card shows. Only a changed value is sent, so an untouched
  // localized label ("Tempo") never overwrites the stored key ("tempo") the plan logic relies on.
  const initialTitle = session.session_type ? typeLabel : ''
  const initialDescription = session.description ?? ''

  async function submit() {
    if (!date || date === session.scheduled_date) {
      setError(t('plan.pickDifferentDate'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await http(`/api/plan/sessions/${session.id}/reschedule`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(friendlyApiError(locale, res.status, json.error, 'plan.moveFailed'))
        return
      }
      setMoving(false)
      onMoved(t('plan.moved', { type: typeLabel, day: dayLabel(date, locale) }))
    } catch {
      setError(t('common.networkError'))
    } finally {
      setBusy(false)
    }
  }

  function startEdit() {
    setEditSport(session.sport_type)
    setEditTitle(initialTitle)
    setEditDescription(initialDescription)
    setEditError(null)
    setEditing(true)
  }

  async function saveEdit() {
    const body: { sportType?: SessionSport; title?: string | null; description?: string | null } = {}
    if (editSport !== session.sport_type) body.sportType = editSport
    if (editTitle.trim() !== initialTitle.trim()) body.title = editTitle.trim() === '' ? null : editTitle.trim()
    if (editDescription.trim() !== initialDescription.trim()) {
      body.description = editDescription.trim() === '' ? null : editDescription.trim()
    }
    if (Object.keys(body).length === 0) {
      setEditError(t('plan.editNothing'))
      return
    }
    setEditBusy(true)
    setEditError(null)
    try {
      const res = await http(`/api/plan/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string; sportType?: string; title?: string | null }
      if (!res.ok) {
        setEditError(friendlyApiError(locale, res.status, json.error, 'plan.editFailed'))
        return
      }
      const newLabel = json.title ? sessionTypeLabel(t, json.title) : sportLabel(t, json.sportType ?? editSport)
      setEditing(false)
      onEdited(t('plan.edited', { type: newLabel, day: dayLabel(session.scheduled_date, locale) }))
    } catch {
      setEditError(t('common.networkError'))
    } finally {
      setEditBusy(false)
    }
  }

  async function remove() {
    setDeleting(true)
    setDeleteError(null)
    try {
      const res = await http(`/api/plan/sessions/${session.id}`, { method: 'DELETE' })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setDeleteError(friendlyApiError(locale, res.status, json.error, 'plan.deleteFailed'))
        return
      }
      onDeleted(t('plan.deleted', { type: typeLabel, day: dayLabel(session.scheduled_date, locale) }))
    } catch {
      setDeleteError(t('common.networkError'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <article
      className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-3 space-y-2"
      aria-label={t('plan.sessionAria', { type: typeLabel, day: dayLabel(session.scheduled_date, locale), status: badge.label })}
    >
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-sm font-semibold text-[var(--foreground)] min-w-0 break-words">
          <span aria-hidden>{SPORT_EMOJI[session.sport_type]} </span>
          {typeLabel}
        </h4>
        {percent === null ? (
          <Badge variant={badge.variant} className="shrink-0">
            {badge.label}
          </Badge>
        ) : (
          <CompletionRing percent={percent} className="shrink-0" />
        )}
      </div>
      {targets && <p className="text-sm text-[var(--foreground)]">{targets}</p>}
      {session.description && (
        <p className="text-xs text-[var(--muted-foreground)] break-words">{session.description}</p>
      )}
      {session.ai_notes && (
        <p className="text-xs italic text-[var(--muted-foreground)] break-words">{session.ai_notes}</p>
      )}
      {session.status === 'completed' && session.completed_activity_id && (
        <Link
          href={`/activities/${session.completed_activity_id}`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--primary)] underline-offset-4 hover:underline"
        >
          {t('plan.viewActivity')}
        </Link>
      )}

      {canMove && !moving && !editing && (
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 flex-1"
            onClick={startEdit}
            aria-label={t('plan.editAria', { type: typeLabel, day: dayLabel(session.scheduled_date, locale) })}
          >
            {t('plan.edit')}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 flex-1"
            onClick={() => {
              setDate(session.scheduled_date)
              setError(null)
              setMoving(true)
            }}
            aria-label={t('plan.moveAria', { type: typeLabel, day: dayLabel(session.scheduled_date, locale) })}
          >
            {t('plan.moveTo')}
          </Button>
        </div>
      )}

      {canMove && editing && (
        <form
          className="space-y-3"
          aria-label={t('plan.editAria', { type: typeLabel, day: dayLabel(session.scheduled_date, locale) })}
          onSubmit={(e) => {
            e.preventDefault()
            void saveEdit()
          }}
        >
          <div className="space-y-1">
            <label htmlFor={sportId} className="block text-xs font-medium text-[var(--foreground)]">
              {t('plan.editSport')}
            </label>
            <select
              id={sportId}
              value={editSport}
              onChange={(e) => setEditSport(e.target.value as SessionSport)}
              className="h-11 w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-3 text-base text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              {SESSION_SPORTS.map((sport) => (
                <option key={sport} value={sport}>
                  {SPORT_EMOJI[sport]} {sportLabel(t, sport)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={titleId} className="block text-xs font-medium text-[var(--foreground)]">
              {t('plan.editTitle')}
            </label>
            <input
              id={titleId}
              type="text"
              value={editTitle}
              maxLength={MAX_TITLE_LENGTH}
              placeholder={sportLabel(t, editSport)}
              onChange={(e) => setEditTitle(e.target.value)}
              aria-describedby={titleHelpId}
              className="h-11 w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-3 text-base text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            />
            <p id={titleHelpId} className="text-xs text-[var(--muted-foreground)]">
              {t('plan.editTitleHelp')}
            </p>
          </div>
          <div className="space-y-1">
            <label htmlFor={descId} className="block text-xs font-medium text-[var(--foreground)]">
              {t('plan.editDescription')}
            </label>
            <textarea
              id={descId}
              rows={4}
              value={editDescription}
              maxLength={MAX_DESCRIPTION_LENGTH}
              onChange={(e) => setEditDescription(e.target.value)}
              aria-describedby={descCountId}
              className="w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            />
            <p id={descCountId} className="text-xs text-[var(--muted-foreground)]">
              {t('plan.editCount', { count: editDescription.length, max: MAX_DESCRIPTION_LENGTH })}
            </p>
          </div>
          {editError && (
            <p id={editErrorId} role="alert" className="text-xs text-[var(--destructive)]">
              {editError}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" className="min-h-11 flex-1" disabled={editBusy}>
              {editBusy ? t('plan.editSaving') : t('plan.editSave')}
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" disabled={editBusy} onClick={() => setEditing(false)}>
              {t('plan.cancel')}
            </Button>
          </div>
        </form>
      )}

      {canMove && moving && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <label htmlFor={inputId} className="block text-xs font-medium text-[var(--foreground)]">
            {t('plan.moveToDate')}
          </label>
          <input
            id={inputId}
            type="date"
            value={date}
            min={minDate}
            max={maxDate}
            onChange={(e) => setDate(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className="h-11 w-full rounded-md border border-[var(--border)] bg-transparent px-3 text-base text-[var(--foreground)]"
          />
          {error && (
            <p id={errorId} role="alert" className="text-xs text-[var(--destructive)]">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" className="min-h-11 flex-1" disabled={busy}>
              {busy ? t('plan.moving') : t('plan.move')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={busy}
              onClick={() => setMoving(false)}
            >
              {t('plan.cancel')}
            </Button>
          </div>
        </form>
      )}

      {canDelete && !moving && !editing && !confirmingDelete && (
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 w-full text-[var(--destructive)]"
          onClick={() => {
            setDeleteError(null)
            setConfirmingDelete(true)
          }}
          aria-label={t('plan.deleteAria', { type: typeLabel, day: dayLabel(session.scheduled_date, locale) })}
        >
          {t('plan.delete')}
        </Button>
      )}

      {canDelete && confirmingDelete && (
        <div
          role="alertdialog"
          aria-label={t('plan.confirmDeleteAria', { type: typeLabel })}
          className="space-y-2 rounded-md border border-[var(--destructive)] p-2"
        >
          <p className="text-xs text-[var(--foreground)]">
            {t('plan.deleteExplain')}
          </p>
          {deleteError && (
            <p id={deleteErrId} role="alert" className="text-xs text-[var(--destructive)]">
              {deleteError}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="destructive"
              className="min-h-11 w-full whitespace-normal"
              disabled={deleting}
              onClick={() => void remove()}
            >
              {deleting ? t('plan.deleting') : t('plan.deleteSession')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11 w-full"
              disabled={deleting}
              autoFocus
              onClick={() => setConfirmingDelete(false)}
            >
              {t('plan.keep')}
            </Button>
          </div>
        </div>
      )}
    </article>
  )
}
