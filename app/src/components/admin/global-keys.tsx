'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import type { GlobalKeyView } from '@/lib/admin/data'

const LABELS: Record<GlobalKeyView['provider'], string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  mistral: 'Mistral',
  openrouter: 'OpenRouter',
}

/** One row per provider. Keys are write-only: the server returns the source and the last 4 characters. */
export function GlobalKeys({ initial }: { initial: GlobalKeyView[] }) {
  const t = useT()
  const [keys, setKeys] = useState(initial)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ provider: string; text: string; error: boolean } | null>(null)

  async function call(provider: string, init: RequestInit, url: string, okText: string) {
    setBusy(provider)
    setMessage(null)
    try {
      const res = await http(url, init)
      const body = (await res.json().catch(() => null)) as { keys?: GlobalKeyView[]; error?: unknown } | null
      if (!res.ok || !body?.keys) {
        const text = typeof body?.error === 'string' && body.error.trim() ? body.error : t('admin.keys.error')
        setMessage({ provider, text, error: true })
        return
      }
      setKeys(body.keys)
      setDrafts((d) => ({ ...d, [provider]: '' }))
      setMessage({ provider, text: okText, error: false })
    } catch {
      setMessage({ provider, text: t('settings.ai.networkError'), error: true })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card>
      <CardContent className="p-4 space-y-5" data-testid="admin-global-keys">
        <p className="text-xs text-[var(--muted-foreground)]">{t('admin.keys.help')}</p>
        {keys.map((k) => {
          const draft = drafts[k.provider] ?? ''
          const id = `admin-key-${k.provider}`
          return (
            <form
              key={k.provider}
              data-testid={`admin-key-${k.provider}`}
              className="space-y-1.5"
              onSubmit={(e) => {
                e.preventDefault()
                void call(
                  k.provider,
                  { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: k.provider, apiKey: draft }) },
                  '/api/admin/keys',
                  t('admin.keys.saved')
                )
              }}
            >
              <label htmlFor={id} className="text-sm font-medium text-[var(--foreground)]">
                {LABELS[k.provider]}
              </label>
              <p className="text-xs text-[var(--muted-foreground)]" data-testid={`admin-key-status-${k.provider}`}>
                {k.source === 'database'
                  ? t('admin.keys.sourceDatabase', { hint: k.hint ?? '' })
                  : k.source === 'env'
                    ? t('admin.keys.sourceEnv', { hint: k.hint ?? '' })
                    : t('admin.keys.sourceNone')}
                {k.source === 'database' && k.envFallback ? ` ${t('admin.keys.envFallback')}` : ''}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id={id}
                  type="password"
                  value={draft}
                  disabled={busy !== null}
                  onChange={(e) => setDrafts((d) => ({ ...d, [k.provider]: e.target.value }))}
                  placeholder={t('admin.keys.placeholder')}
                  maxLength={512}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className="min-h-11 sm:flex-1"
                />
                <div className="flex gap-2">
                  <Button type="submit" disabled={busy !== null || draft.trim().length === 0} className="min-h-11">
                    {busy === k.provider ? t('admin.keys.saving') : k.source === 'database' ? t('admin.keys.replace') : t('admin.keys.set')}
                  </Button>
                  {k.source === 'database' && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy !== null}
                      className="min-h-11"
                      onClick={() =>
                        void call(k.provider, { method: 'DELETE' }, `/api/admin/keys?provider=${k.provider}`, t('admin.keys.removed'))
                      }
                    >
                      {t('admin.keys.remove')}
                    </Button>
                  )}
                </div>
              </div>
              {message?.provider === k.provider && (
                <p role={message.error ? 'alert' : 'status'} className={`text-xs ${message.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}`}>
                  {message.text}
                </p>
              )}
            </form>
          )
        })}
      </CardContent>
    </Card>
  )
}
