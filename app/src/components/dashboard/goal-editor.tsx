'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { http } from '@/lib/http'
import { useLocale, useT } from '@/lib/i18n/client'
import { friendlyApiError, friendlyNetworkError } from '@/lib/i18n/friendly-error'
import { GOAL_MAX_LENGTH } from '@/lib/profile/goal'

/** Dashboard goal (profiles.primary_goal) with an inline editor. An empty goal shows "Set a goal". */
export function GoalEditor({ goal }: { goal: string | null }) {
  const router = useRouter()
  const t = useT()
  const locale = useLocale()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(goal ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function start() {
    setValue(goal ?? '')
    setError(null)
    setEditing(true)
  }

  function cancel() {
    setEditing(false)
    setError(null)
  }

  async function save() {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await http('/api/profile/goal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: value }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: unknown }
        setError(friendlyApiError(locale, res.status, body.error))
        return
      }
      setEditing(false)
      router.refresh()
    } catch {
      setError(friendlyNetworkError(locale))
    } finally {
      setSaving(false)
    }
  }

  const buttonClass =
    'inline-flex min-h-9 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50'

  if (editing) {
    return (
      <div className="mt-2 space-y-2" data-testid="goal-editor">
        <label htmlFor="dashboard-goal" className="sr-only">
          {t('dash.goalLabel')}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="dashboard-goal"
            autoFocus
            value={value}
            maxLength={GOAL_MAX_LENGTH}
            disabled={saving}
            placeholder={t('dash.goalPlaceholder')}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void save()
              } else if (e.key === 'Escape') {
                cancel()
              }
            }}
            className="min-h-9 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          />
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className={`${buttonClass} bg-[var(--primary)] text-[var(--primary-foreground)]`}
          >
            {saving ? t('dash.goalSaving') : t('dash.goalSave')}
          </button>
          <button
            type="button"
            onClick={cancel}
            disabled={saving}
            className={`${buttonClass} border border-[var(--border)]`}
          >
            {t('dash.goalCancel')}
          </button>
        </div>
        <p aria-live="polite" className="text-xs text-[var(--destructive)]">
          {error}
        </p>
      </div>
    )
  }

  return (
    <div className="mt-1 flex flex-wrap items-center gap-2" data-testid="goal-display">
      {goal ? (
        <>
          <p className="text-sm text-[var(--muted-foreground)]">{t('dash.goal', { goal })}</p>
          <button
            type="button"
            onClick={start}
            aria-label={t('dash.goalEdit')}
            className="inline-flex size-9 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="size-4" aria-hidden>
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-[var(--muted-foreground)]">{t('dash.goalNone')}</p>
          <button type="button" onClick={start} className={`${buttonClass} text-[var(--primary)] hover:underline`}>
            {t('dash.goalSet')}
          </button>
        </>
      )}
    </div>
  )
}
