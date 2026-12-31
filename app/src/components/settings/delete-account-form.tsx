'use client'

import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { AthleteDialog } from '@/components/athlete/athlete-dialog'
import { createClient } from '@/lib/supabase/client'
import { http } from '@/lib/http'
import { friendlyApiError } from '@/lib/i18n/friendly-error'
import { useLocale, useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'

/** Where the Google sign-in returns to: the section itself. A same-origin path (see safeNextPath). */
const RETURN_PATH = '/settings#delete-account'

const STEPS = [
  'strava',
  'webhook_events',
  'storage',
  'access_lists',
  'auth_user',
  'check',
  'setup',
] as const

type Phase =
  | { kind: 'idle' }
  | { kind: 'reauth' }
  | { kind: 'admin' }
  | { kind: 'failed'; step: string | null }
  | { kind: 'error'; message: string }

/**
 * Confirmation and request of the delete account section (spec account-deletion, Req 2.5, 2.6, 3.4, 7.2).
 *
 *  - The delete button stays disabled until the typed word matches (case-insensitive) and a visible
 *    line, linked with `aria-describedby`, says why.
 *  - The button opens a final dialog. Only its confirm button sends `DELETE /api/account`.
 *  - 200: full navigation to /account-deleted. 401 `reauth_required`: offer the Google sign-in again,
 *    returning to this section. 409: the admin message, no button. 500: the failed step in words and
 *    "Try again".
 *  - "Try again" is a `fetch` from this already loaded page, never a navigation: after the access
 *    list step the proxy signs a page request out (the email is no longer allowed), the API does not.
 */
export function DeleteAccountForm({ word, isAdmin }: { word: string; isAdmin: boolean }) {
  const t = useT()
  const locale = useLocale()
  const [typed, setTyped] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState<Phase>(isAdmin ? { kind: 'admin' } : { kind: 'idle' })
  const [signInBusy, setSignInBusy] = useState(false)
  const [signInError, setSignInError] = useState(false)
  const inputId = useId()
  const hintId = useId()

  const matches = typed.trim().toUpperCase() === word

  async function sendDelete() {
    setDialogOpen(false)
    setBusy(true)
    try {
      const res = await http('/api/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: typed.trim() }),
      })
      if (res.ok) {
        // Full navigation on purpose: the session is gone and a client route change would keep the old tree.
        // Stay busy while the browser leaves the page.
        const done = new URL('/account-deleted', window.location.origin).href
        window.location.assign(done)
        return
      }
      setBusy(false)
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        reason?: string
        step?: string
      }
      if (res.status === 401 && body.reason === 'reauth_required') {
        setPhase({ kind: 'reauth' })
      } else if (res.status === 409) {
        setPhase({ kind: 'admin' })
      } else if (res.status === 500) {
        setPhase({ kind: 'failed', step: typeof body.step === 'string' ? body.step : null })
      } else {
        setPhase({ kind: 'error', message: friendlyApiError(locale, res.status, body.error) })
      }
    } catch {
      // No answer: the request may or may not have run, and the retry is safe (idempotent).
      setBusy(false)
      setPhase({ kind: 'failed', step: null })
    }
  }

  async function signInAgain() {
    setSignInBusy(true)
    setSignInError(false)
    const redirectTo = `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(RETURN_PATH)}`
    try {
      const { error } = await createClient().auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo },
      })
      if (error) throw error
      // On success the browser leaves for Google.
    } catch {
      setSignInBusy(false)
      setSignInError(true)
    }
  }

  const stepLabel = (step: string | null) =>
    step && (STEPS as readonly string[]).includes(step)
      ? t(`accountDelete.step.${step}` as DictKey)
      : null

  const alertClass =
    'space-y-2 rounded-md border border-[var(--destructive)]/50 bg-[var(--destructive)]/10 p-3 text-sm text-[var(--foreground)]'

  if (phase.kind === 'admin') {
    return (
      <div role="alert" data-testid="delete-account-admin" className={alertClass}>
        <p className="font-semibold">{t('accountDelete.admin.title')}</p>
        <p>{t('accountDelete.admin.body')}</p>
      </div>
    )
  }

  return (
    <div className="space-y-3 border-t border-[var(--border)] pt-4">
      <h3 className="text-sm font-semibold text-[var(--foreground)]">
        {t('accountDelete.confirm.title')}
      </h3>
      <div className="space-y-1">
        <label htmlFor={inputId} className="block text-sm text-[var(--foreground)]">
          {t('accountDelete.confirm.label', { word })}
        </label>
        <input
          id={inputId}
          type="text"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          disabled={busy || phase.kind === 'failed'}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={hintId}
          data-testid="delete-account-word"
          className="h-11 w-full max-w-xs rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--foreground)] focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:outline-none"
        />
      </div>

      <p
        id={hintId}
        className="text-xs text-[var(--muted-foreground)]"
        data-testid="delete-account-hint"
      >
        {matches ? t('accountDelete.confirm.hintOn') : t('accountDelete.confirm.hintOff', { word })}
      </p>

      {phase.kind === 'reauth' ? (
        <div data-testid="delete-account-reauth" className={alertClass} role="alert">
          <p className="font-semibold">{t('accountDelete.reauth.title')}</p>
          <p>{t('accountDelete.reauth.body')}</p>
          {signInError && (
            <p className="text-[var(--destructive)]">{t('accountDelete.reauth.failed')}</p>
          )}
          <Button
            type="button"
            className="min-h-11 whitespace-normal"
            disabled={signInBusy}
            onClick={() => void signInAgain()}
          >
            {signInBusy ? t('accountDelete.reauth.starting') : t('accountDelete.reauth.button')}
          </Button>
        </div>
      ) : (
        <>
          {phase.kind === 'failed' ? (
            <div data-testid="delete-account-failed" className={alertClass} role="alert">
              <p className="font-semibold">{t('accountDelete.failed.title')}</p>
              <p>
                {stepLabel(phase.step)
                  ? t('accountDelete.failed.body', { step: stepLabel(phase.step) as string })
                  : t('accountDelete.failed.generic')}
              </p>
              <Button
                type="button"
                variant="destructive"
                className="min-h-11 whitespace-normal"
                disabled={busy}
                onClick={() => void sendDelete()}
              >
                {busy ? t('accountDelete.failed.retrying') : t('accountDelete.failed.retry')}
              </Button>
            </div>
          ) : (
            <>
              {phase.kind === 'error' && (
                <p role="alert" className="text-sm text-[var(--destructive)]">
                  {phase.message}
                </p>
              )}
              <Button
                type="button"
                variant="destructive"
                className="min-h-11 w-full whitespace-normal sm:w-auto"
                disabled={!matches || busy}
                aria-describedby={hintId}
                data-testid="delete-account-button"
                onClick={() => setDialogOpen(true)}
              >
                {busy ? t('accountDelete.deleting') : t('accountDelete.button')}
              </Button>
            </>
          )}
        </>
      )}

      {dialogOpen && (
        <AthleteDialog
          testId="delete-account-dialog"
          title={t('accountDelete.dialog.title')}
          onClose={() => setDialogOpen(false)}
        >
          <p className="text-sm text-[var(--muted-foreground)]">{t('accountDelete.dialog.body')}</p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              data-autofocus
              onClick={() => setDialogOpen(false)}
            >
              {t('accountDelete.dialog.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11 whitespace-normal"
              onClick={() => void sendDelete()}
            >
              {t('accountDelete.dialog.confirm')}
            </Button>
          </div>
        </AthleteDialog>
      )}
    </div>
  )
}
