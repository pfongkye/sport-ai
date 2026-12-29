'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import type { AllowListView } from '@/lib/admin/data'

const EMAIL_RE = /^[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[^\s@,;<>()"']+$/

/** Who may sign in. Empty (no saved email, no ALLOWED_EMAILS) means everyone with a Google login. */
export function AllowList({ initial }: { initial: AllowListView }) {
  const t = useT()
  const [view, setView] = useState(initial)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function change(target: string, allowed: boolean) {
    setBusy(true)
    setError(null)
    try {
      const res = await http('/api/admin/allowed-emails', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: target, allowed }),
      })
      const body = (await res.json().catch(() => null)) as (AllowListView & { error?: unknown }) | null
      if (!res.ok || !body || !Array.isArray(body.saved)) {
        setError(typeof body?.error === 'string' && body.error.trim() ? body.error : t('admin.allow.error'))
        return
      }
      setView(body)
      if (allowed) setEmail('')
    } catch {
      setError(t('settings.ai.networkError'))
    } finally {
      setBusy(false)
    }
  }

  function add(e: React.FormEvent) {
    e.preventDefault()
    const value = email.trim().toLowerCase()
    if (!EMAIL_RE.test(value)) {
      setError(t('admin.access.invalidEmail'))
      return
    }
    void change(value, true)
  }

  return (
    <Card>
      <CardContent className="p-4 space-y-4" data-testid="admin-allow-list">
        <p className="text-xs text-[var(--muted-foreground)]">{t('admin.allow.help')}</p>
        {view.open && (
          <p role="note" data-testid="admin-allow-open" className="rounded-md border border-[var(--border)] bg-[var(--muted)] p-2 text-xs text-[var(--foreground)]">
            {t('admin.allow.open')}
          </p>
        )}

        <form onSubmit={add} noValidate className="space-y-1.5">
          <label htmlFor="admin-allow-email" className="text-sm font-medium text-[var(--foreground)]">
            {t('admin.allow.addLabel')}
          </label>
          <div className="flex gap-2">
            <Input
              id="admin-allow-email"
              type="email"
              value={email}
              disabled={busy}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('admin.access.addPlaceholder')}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="min-h-11 flex-1"
            />
            <Button type="submit" variant="outline" disabled={busy} className="min-h-11">
              {t('admin.access.add')}
            </Button>
          </div>
        </form>

        {error && (
          <p role="alert" className="text-xs text-[var(--destructive)]">
            {error}
          </p>
        )}

        <ul className="divide-y divide-[var(--border)]">
          {view.saved.map((r) => (
            <li key={r.email} data-testid="admin-allowed" data-email={r.email} className="flex items-center justify-between gap-3 py-2">
              <span className="text-sm text-[var(--foreground)] break-all">{r.email}</span>
              <Button type="button" variant="outline" disabled={busy} className="min-h-11 shrink-0" onClick={() => void change(r.email, false)}>
                {t('admin.keys.remove')}
              </Button>
            </li>
          ))}
          {view.env
            .filter((e) => !view.saved.some((r) => r.email === e))
            .map((e) => (
              <li key={`env-${e}`} data-testid="admin-allowed-env" className="py-2">
                <p className="text-sm text-[var(--foreground)] break-all">{e}</p>
                <p className="text-xs text-[var(--muted-foreground)]">{t('admin.allow.viaEnv')}</p>
              </li>
            ))}
        </ul>
      </CardContent>
    </Card>
  )
}
