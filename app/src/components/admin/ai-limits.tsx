'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import type { LimitsStatus } from '@/lib/admin/data'

const MAX = 100000

/** Parses the field: '' is "no limit" (null), a whole number from 0 to 100000 is a cap, anything else is invalid (undefined). */
export function parseCapField(text: string): number | null | undefined {
  const v = text.trim()
  if (v === '') return null
  if (!/^\d{1,6}$/.test(v)) return undefined
  const n = Number(v)
  return n <= MAX ? n : undefined
}

/** Saves a cap through PUT /api/admin/limits. Returns the error text, or null on success. */
export async function saveCap(body: Record<string, unknown>, fallback: string): Promise<string | null> {
  try {
    const res = await http('/api/admin/limits', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.ok) return null
    const data = (await res.json().catch(() => null)) as { error?: unknown } | null
    return typeof data?.error === 'string' && data.error.trim() ? data.error : fallback
  } catch {
    return fallback
  }
}

/** The limit that applies to every athlete without their own key. */
export function AiLimits({ initialCap, status }: { initialCap: number | null; status: LimitsStatus }) {
  const t = useT()
  const [text, setText] = useState(initialCap === null ? '' : String(initialCap))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const cap = parseCapField(text)
    if (cap === undefined) {
      setMessage({ text: t('admin.limits.invalid'), error: true })
      return
    }
    setBusy(true)
    setMessage(null)
    const error = await saveCap({ scope: 'global', cap }, t('admin.limits.error'))
    setBusy(false)
    setMessage(error ? { text: error, error: true } : { text: t('admin.limits.saved'), error: false })
  }

  return (
    <Card>
      <CardContent className="p-4" data-testid="admin-ai-limits">
        <form onSubmit={save} noValidate className="space-y-3">
          <p className="text-xs text-[var(--muted-foreground)]">{t('admin.limits.help')}</p>
          <p className="text-xs text-[var(--muted-foreground)]">{t('admin.limits.failOpen')}</p>
          {status.ok ? (
            <p data-testid="admin-limits-status" className="text-xs text-[var(--muted-foreground)]">
              {t('admin.limits.statusOk')}
            </p>
          ) : (
            <p role="alert" data-testid="admin-limits-status" className="rounded-md border border-[var(--destructive)] p-2 text-xs text-[var(--destructive)]">
              {t('admin.limits.statusDown', { reason: t(status.reason === 'migration' ? 'admin.limits.reasonMigration' : 'admin.limits.reasonDatabase') })}
            </p>
          )}
          <div className="space-y-1.5">
            <label htmlFor="admin-global-cap" className="text-sm font-medium text-[var(--foreground)]">
              {t('admin.limits.globalLabel')}
            </label>
            <div className="flex gap-2">
              <Input
                id="admin-global-cap"
                inputMode="numeric"
                value={text}
                disabled={busy}
                onChange={(e) => setText(e.target.value)}
                placeholder={t('admin.limits.placeholder')}
                autoComplete="off"
                className="min-h-11 flex-1"
              />
              <Button type="submit" disabled={busy} className="min-h-11">
                {t('admin.limits.save')}
              </Button>
            </div>
          </div>
          {message && (
            <p role={message.error ? 'alert' : 'status'} className={`text-xs ${message.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}`}>
              {message.text}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  )
}
