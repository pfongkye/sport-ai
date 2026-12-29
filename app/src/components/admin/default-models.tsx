'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import { AVAILABLE_MODELS, DEFAULT_MODELS, type AdminDefaultModels, type DefaultModelKey } from '@/lib/ai/models'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { AIProvider } from '@/types/database'

const PROVIDERS: { id: AIProvider; label: string }[] = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'google', label: 'Google' },
  { id: 'mistral', label: 'Mistral' },
  { id: 'openrouter', label: 'OpenRouter' },
]

const FIELDS: { key: DefaultModelKey; label: DictKey }[] = [
  { key: 'default', label: 'admin.models.default' },
  { key: 'coach', label: 'settings.aiModels.coach' },
  { key: 'analyst', label: 'settings.aiModels.analyst' },
  { key: 'nutrition', label: 'settings.aiModels.nutrition' },
  { key: 'meal', label: 'settings.aiModels.meal' },
  { key: 'habits', label: 'settings.aiModels.habits' },
]

const fieldClass =
  'w-full min-h-11 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]'

/** Default model per provider, for athletes who never changed their model. Empty field: built-in default. */
export function DefaultModels({ initial }: { initial: AdminDefaultModels }) {
  const t = useT()
  const [saved, setSaved] = useState(initial)
  const [provider, setProvider] = useState<AIProvider>('openai')
  const [values, setValues] = useState<Record<string, string>>({ ...(initial.openai ?? {}) })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)

  function pick(next: AIProvider) {
    setProvider(next)
    setValues({ ...(saved[next] ?? {}) })
    setMessage(null)
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      const res = await http('/api/admin/models', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, models: values }),
      })
      const body = (await res.json().catch(() => null)) as { defaults?: AdminDefaultModels; error?: unknown } | null
      if (!res.ok || !body?.defaults) {
        setMessage({ text: typeof body?.error === 'string' && body.error.trim() ? body.error : t('admin.models.error'), error: true })
        return
      }
      setSaved(body.defaults)
      setValues({ ...(body.defaults[provider] ?? {}) })
      setMessage({ text: t('admin.models.saved'), error: false })
    } catch {
      setMessage({ text: t('settings.ai.networkError'), error: true })
    } finally {
      setBusy(false)
    }
  }

  const listId = `admin-models-${provider}`
  return (
    <Card>
      <CardContent className="p-4" data-testid="admin-default-models">
        <form onSubmit={save} className="space-y-4">
          <p className="text-xs text-[var(--muted-foreground)]">{t('admin.models.help')}</p>
          <div className="space-y-1.5">
            <label htmlFor="admin-models-provider" className="text-sm font-medium text-[var(--foreground)]">
              {t('admin.models.provider')}
            </label>
            <select id="admin-models-provider" value={provider} disabled={busy} onChange={(e) => pick(e.target.value as AIProvider)} className={fieldClass}>
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <datalist id={listId}>
            {AVAILABLE_MODELS[provider].map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </datalist>
          {FIELDS.map((f) => (
            <div key={f.key} className="space-y-1.5">
              <label htmlFor={`admin-model-${f.key}`} className="text-sm font-medium text-[var(--foreground)]">
                {t(f.label)}
              </label>
              <Input
                id={`admin-model-${f.key}`}
                value={values[f.key] ?? ''}
                disabled={busy}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                list={listId}
                maxLength={100}
                placeholder={t('admin.models.builtin', { model: DEFAULT_MODELS[provider] })}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="min-h-11"
              />
            </div>
          ))}
          {message && (
            <p role={message.error ? 'alert' : 'status'} className={`text-xs ${message.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}`}>
              {message.text}
            </p>
          )}
          <Button type="submit" disabled={busy} className="min-h-11">
            {busy ? t('admin.models.saving') : t('admin.models.save')}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
