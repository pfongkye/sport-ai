'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { http } from '@/lib/http'
import { useLocale, useT } from '@/lib/i18n/client'
import { FEATURES, type Feature } from '@/lib/features/types'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { AthleteAccess } from '@/lib/admin/data'

const FEATURE_LABEL: Record<Feature, DictKey> = { nutrition: 'nav.nutrition', routes: 'nav.routes' }
const FEATURE_ENV: Record<Feature, string> = { nutrition: 'FEATURE_NUTRITION_EMAILS', routes: 'FEATURE_ROUTES_EMAILS' }
const EMAIL_RE = /^[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[^\s@,;<>()"']+$/

/** Per-athlete module switches. Env-listed modules are shown on and locked: only the database grant can be edited here. */
export function AthleteAccessList({ initial }: { initial: AthleteAccess[] }) {
  const t = useT()
  const locale = useLocale()
  const [rows, setRows] = useState(initial)
  const [query, setQuery] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? rows.filter((r) => r.email.includes(q)) : rows
  }, [rows, query])

  async function toggle(email: string, feature: Feature, enabled: boolean) {
    const cell = `${email}:${feature}`
    setBusy(cell)
    setError(null)
    try {
      const res = await http('/api/admin/features', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, feature, enabled }),
      })
      const body = (await res.json().catch(() => null)) as { granted?: boolean; viaEnv?: boolean; error?: unknown } | null
      if (!res.ok || typeof body?.granted !== 'boolean') {
        setError(typeof body?.error === 'string' && body.error.trim() ? body.error : t('admin.access.error'))
        return
      }
      const granted = body.granted
      const viaEnv = body.viaEnv === true
      setRows((all) => all.map((r) => (r.email === email ? { ...r, features: { ...r.features, [feature]: { granted, viaEnv } } } : r)))
    } catch {
      setError(t('settings.ai.networkError'))
    } finally {
      setBusy(null)
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault()
    const email = newEmail.trim().toLowerCase()
    if (!EMAIL_RE.test(email)) {
      setError(t('admin.access.invalidEmail'))
      return
    }
    setError(null)
    if (!rows.some((r) => r.email === email)) {
      const blank = Object.fromEntries(FEATURES.map((f) => [f, { granted: false, viaEnv: false }])) as AthleteAccess['features']
      setRows((all) => [...all, { email, userId: null, lastSignInAt: null, ownKeyProvider: null, features: blank }].sort((a, b) => a.email.localeCompare(b.email)))
    }
    setNewEmail('')
    setQuery(email)
  }

  return (
    <Card>
      <CardContent className="p-4 space-y-4" data-testid="admin-access">
        <p className="text-xs text-[var(--muted-foreground)]">{t('admin.access.help')}</p>

        <div className="space-y-1.5">
          <label htmlFor="admin-search" className="text-sm font-medium text-[var(--foreground)]">
            {t('admin.access.search')}
          </label>
          <Input
            id="admin-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            className="min-h-11"
          />
        </div>

        <form onSubmit={add} noValidate className="space-y-1.5">
          <label htmlFor="admin-add-email" className="text-sm font-medium text-[var(--foreground)]">
            {t('admin.access.addLabel')}
          </label>
          <div className="flex gap-2">
            <Input
              id="admin-add-email"
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder={t('admin.access.addPlaceholder')}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="min-h-11 flex-1"
            />
            <Button type="submit" variant="outline" className="min-h-11">
              {t('admin.access.add')}
            </Button>
          </div>
        </form>

        {error && (
          <p role="alert" className="text-xs text-[var(--destructive)]">
            {error}
          </p>
        )}

        {shown.length === 0 ? (
          <p className="text-sm text-[var(--muted-foreground)]">{t('admin.access.empty')}</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {shown.map((r) => (
              <li key={r.email} data-testid="admin-athlete" data-email={r.email} className="py-3 space-y-2">
                <div>
                  <p className="text-sm font-medium text-[var(--foreground)] break-all">{r.email}</p>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    {r.lastSignInAt
                      ? t('admin.access.lastSignIn', { date: new Date(r.lastSignInAt).toLocaleDateString(locale) })
                      : t('admin.access.neverSignedIn')}
                    {r.ownKeyProvider ? ` · ${t('admin.access.ownKey', { provider: r.ownKeyProvider })}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-1">
                  {FEATURES.map((f) => {
                    const cell = r.features[f]
                    const on = cell.granted || cell.viaEnv
                    const id = `admin-${f}-${r.email}`
                    return (
                      <div key={f}>
                        <label htmlFor={id} className="flex min-h-11 items-center gap-2 text-sm text-[var(--foreground)]">
                          <input
                            id={id}
                            type="checkbox"
                            className="size-5 accent-[var(--primary)]"
                            checked={on}
                            disabled={cell.viaEnv || busy !== null}
                            onChange={(e) => void toggle(r.email, f, e.target.checked)}
                          />
                          {t(FEATURE_LABEL[f])}
                        </label>
                        {cell.viaEnv && (
                          <p className="text-xs text-[var(--muted-foreground)] max-w-56">{t('admin.access.viaEnv', { variable: FEATURE_ENV[f] })}</p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
