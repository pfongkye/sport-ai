'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import { AVAILABLE_MODELS, DEFAULT_MODELS, modelLabel } from '@/lib/ai/models'
import type { AIProvider } from '@/types/database'

export interface AISettingsView {
  provider: AIProvider
  model: string
  hasKey: boolean
  keyHint: string | null
  /** true: OpenRouter accepted the key; false: could not be checked; null/absent: not checked. */
  verified?: boolean | null
}

const PROVIDERS: { id: AIProvider; label: string }[] = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'google', label: 'Google' },
  { id: 'mistral', label: 'Mistral' },
  { id: 'openrouter', label: 'OpenRouter' },
]

const fieldClass =
  'w-full min-h-11 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]'

/** Provider, model and API key. The key is write-only: the server returns only whether one is saved and its last 4 characters. */
export function AIProviderSettings({
  initial,
  mealAnalysis,
}: {
  initial: AISettingsView
  /** Whether this athlete has the nutrition feature: only then are meal analysis and photo hints shown. */
  mealAnalysis: boolean
}) {
  const t = useT()
  const router = useRouter()
  const [saved, setSaved] = useState(initial)
  const [provider, setProvider] = useState<AIProvider>(initial.provider)
  const [model, setModel] = useState(initial.model)
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)

  const changed = provider !== saved.provider
  const showKeyWarning = changed && saved.hasKey && !apiKey

  function pickProvider(next: AIProvider) {
    setProvider(next)
    setModel(DEFAULT_MODELS[next])
    setMessage(null)
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      const res = await http('/api/settings/ai', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, model, apiKey }),
      })
      if (!res.ok) {
        // The server answers { error: <localized message>, code }. Anything else (HTML 502, empty body) gets the generic text.
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null
        const text = typeof body?.error === 'string' && body.error.trim() ? body.error : t('settings.ai.error')
        setMessage({ text, error: true })
        return
      }
      const next = (await res.json()) as AISettingsView
      setSaved(next)
      setProvider(next.provider)
      setModel(next.model)
      setApiKey('')
      router.refresh() // the per-role models section depends on the provider (a provider change clears overrides)
      setMessage({ text: next.verified === false ? t('settings.ai.savedUnverified') : t('settings.ai.saved'), error: false })
    } catch {
      setMessage({ text: t('settings.ai.networkError'), error: true })
    } finally {
      setBusy(false)
    }
  }

  async function removeKey() {
    setBusy(true)
    setMessage(null)
    try {
      const res = await http('/api/settings/ai', { method: 'DELETE' })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null
        setMessage({ text: typeof body?.error === 'string' && body.error.trim() ? body.error : t('settings.ai.error'), error: true })
        return
      }
      const next = (await res.json()) as AISettingsView
      setSaved(next)
      setProvider(next.provider)
      setModel(next.model)
      setApiKey('')
      router.refresh()
      setMessage({ text: t('settings.ai.removed'), error: false })
    } catch {
      setMessage({ text: t('settings.ai.networkError'), error: true })
    } finally {
      setBusy(false)
    }
  }

  const suggestions = AVAILABLE_MODELS[provider]

  return (
    <Card>
      <CardContent className="p-4">
        <form onSubmit={save} className="space-y-4" data-testid="ai-provider-form">
          <p className="text-xs text-[var(--muted-foreground)]">{t(mealAnalysis ? 'settings.ai.help' : 'settings.ai.helpNoMeal')}</p>

          <div className="space-y-1.5">
            <label htmlFor="ai-provider" className="text-sm font-medium text-[var(--foreground)]">
              {t('settings.ai.provider')}
            </label>
            <select
              id="ai-provider"
              value={provider}
              disabled={busy}
              onChange={(e) => pickProvider(e.target.value as AIProvider)}
              className={fieldClass}
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ai-model" className="text-sm font-medium text-[var(--foreground)]">
              {t('settings.ai.model')}
            </label>
            <Input
              id="ai-model"
              value={model}
              disabled={busy}
              onChange={(e) => setModel(e.target.value)}
              list="ai-model-suggestions"
              maxLength={100}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="min-h-11"
            />
            <datalist id="ai-model-suggestions">
              {suggestions.map((m) => (
                <option key={m.id} value={m.id}>
                  {modelLabel(m.label, mealAnalysis)}
                </option>
              ))}
            </datalist>
            {provider === 'openrouter' && (
              <p className="text-xs text-[var(--muted-foreground)]">{t('settings.ai.modelHelp')}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ai-api-key" className="text-sm font-medium text-[var(--foreground)]">
              {t('settings.ai.apiKey')}
            </label>
            <Input
              id="ai-api-key"
              type="password"
              value={apiKey}
              disabled={busy}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                saved.hasKey && saved.keyHint ? `••••${saved.keyHint}` : t('settings.ai.keyPlaceholder')
              }
              maxLength={512}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="min-h-11"
            />
            <p className="text-xs text-[var(--muted-foreground)]" data-testid="ai-key-status">
              {saved.hasKey
                ? t('settings.ai.keySaved', { hint: saved.keyHint ?? '' })
                : t('settings.ai.keyNone')}
            </p>
            {provider === 'openrouter' && (
              <p className="text-xs text-[var(--muted-foreground)]">
                {t('settings.ai.openrouterHelp')}{' '}
                <a
                  href="https://openrouter.ai/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  {t('settings.ai.getKey')}
                </a>
              </p>
            )}
            {showKeyWarning && (
              <p
                role="note"
                data-testid="ai-switch-warning"
                className="rounded-md border border-[var(--border)] bg-[var(--muted)] p-2 text-xs text-[var(--foreground)]"
              >
                {t('settings.ai.switchWarn')}
              </p>
            )}
          </div>

          {message && (
            <p
              role={message.error ? 'alert' : 'status'}
              className={`text-xs ${message.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}`}
            >
              {message.text}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || showKeyWarning} className="min-h-11">
              {busy ? t('settings.ai.saving') : t('settings.ai.save')}
            </Button>
            {saved.hasKey && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void removeKey()}
                className="min-h-11"
              >
                {t('settings.ai.remove')}
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
