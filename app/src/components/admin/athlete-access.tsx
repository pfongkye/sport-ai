'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { parseCapField, saveCap } from '@/components/admin/ai-limits'
import { http } from '@/lib/http'
import { useLocale, useT } from '@/lib/i18n/client'
import { FEATURES, type Feature } from '@/lib/features/types'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { AthleteAccess } from '@/lib/admin/data'

const FEATURE_LABEL: Record<Feature, DictKey> = { nutrition: 'nav.nutrition', routes: 'nav.routes' }
const EMAIL_RE = /^[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[^\s@,;<>()"']+$/

/** Per-athlete module switches. */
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
      const body = (await res.json().catch(() => null)) as { granted?: boolean; error?: unknown } | null
      if (!res.ok || typeof body?.granted !== 'boolean') {
        setError(typeof body?.error === 'string' && body.error.trim() ? body.error : t('admin.access.error'))
        return
      }
      const granted = body.granted
      setRows((all) => all.map((r) => (r.email === email ? { ...r, features: { ...r.features, [feature]: granted } } : r)))
    } catch {
      setError(t('settings.ai.networkError'))
    } finally {
      setBusy(null)
    }
  }

  async function setCap(row: AthleteAccess, text: string) {
    const cap = parseCapField(text)
    if (cap === undefined) {
      setError(t('admin.limits.invalid'))
      return
    }
    setBusy(`cap:${row.email}`)
    setError(null)
    const failure = await saveCap({ scope: 'user', userId: row.userId, cap }, t('admin.limits.error'))
    setBusy(null)
    if (failure) setError(failure)
    else setRows((all) => all.map((r) => (r.email === row.email ? { ...r, aiCap: cap } : r)))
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
      const blank = Object.fromEntries(FEATURES.map((f) => [f, false])) as AthleteAccess['features']
      setRows((all) => [...all, { email, userId: null, lastSignInAt: null, ownKeyProvider: null, aiCap: null, aiUsedToday: 0, features: blank }].sort((a, b) => a.email.localeCompare(b.email)))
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
                    const id = `admin-${f}-${r.email}`
                    return (
                      <div key={f}>
                        <label htmlFor={id} className="flex min-h-11 items-center gap-2 text-sm text-[var(--foreground)]">
                          <input
                            id={id}
                            type="checkbox"
                            className="size-5 accent-[var(--primary)]"
                            checked={r.features[f]}
                            disabled={busy !== null}
                            onChange={(e) => void toggle(r.email, f, e.target.checked)}
                          />
                          {t(FEATURE_LABEL[f])}
                        </label>
                      </div>
                    )
                  })}
                </div>
                {r.userId && (
                  <div className="space-y-1">
                    {r.ownKeyProvider ? (
                      <p className="text-xs text-[var(--muted-foreground)]">{t('admin.limits.ownKeyNote')}</p>
                    ) : (
                      <CapField row={r} busy={busy !== null} onSave={(text) => void setCap(r, text)} />
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

/** Per-athlete daily AI limit: empty uses the limit for every athlete. */
function CapField({ row, busy, onSave }: { row: AthleteAccess; busy: boolean; onSave: (text: string) => void }) {
  const t = useT()
  const [text, setText] = useState(row.aiCap === null ? '' : String(row.aiCap))
  const id = `admin-cap-${row.email}`
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        onSave(text)
      }}
      className="space-y-1"
    >
      <label htmlFor={id} className="text-xs font-medium text-[var(--foreground)]">
        {t('admin.limits.userLabel')}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          inputMode="numeric"
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('admin.limits.placeholder')}
          autoComplete="off"
          className="min-h-11 flex-1"
        />
        <Button type="submit" variant="outline" disabled={busy} className="min-h-11">
          {t('admin.limits.save')}
        </Button>
      </div>
      <p className="text-xs text-[var(--muted-foreground)]">
        {t('admin.limits.userHelp')} {t('admin.limits.usedToday', { count: String(row.aiUsedToday) })}
      </p>
    </form>
  )
}
