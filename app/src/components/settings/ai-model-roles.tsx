'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import { DEFAULT_MODELS, suggestionsForRole, type AIRole } from '@/lib/ai/models'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { AIProvider } from '@/types/database'

export type RoleModelsView = Partial<Record<AIRole, string | null>>

const LABELS: Record<AIRole, { label: DictKey; hint: DictKey }> = {
  coach: { label: 'settings.aiModels.coach', hint: 'settings.aiModels.coachHint' },
  analyst: { label: 'settings.aiModels.analyst', hint: 'settings.aiModels.analystHint' },
  nutrition: { label: 'settings.aiModels.nutrition', hint: 'settings.aiModels.nutritionHint' },
  meal: { label: 'settings.aiModels.meal', hint: 'settings.aiModels.mealHint' },
  habits: { label: 'settings.aiModels.habits', hint: 'settings.aiModels.habitsHint' },
}

/** Optional model per role. Empty means the default model. Same provider and API key as the section above. */
export function AIModelRoles({
  initial,
  roles,
  provider,
  defaultModel,
}: {
  initial: RoleModelsView
  /** Roles to show: the server passes only those of the modules this athlete has. */
  roles: readonly AIRole[]
  provider: AIProvider
  /** The athlete's own model (what an empty field falls back to). */
  defaultModel?: string
}) {
  const t = useT()
  const [values, setValues] = useState<RoleModelsView>(initial)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const fallback = defaultModel || DEFAULT_MODELS[provider]

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      const res = await http('/api/settings/ai/models', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null
        const text =
          typeof body?.error === 'string' && body.error.trim()
            ? body.error
            : t('settings.aiModels.error')
        setMessage({ text, error: true })
        return
      }
      const body = (await res.json()) as { models: RoleModelsView }
      setValues(body.models)
      setMessage({ text: t('settings.aiModels.saved'), error: false })
    } catch {
      setMessage({ text: t('settings.ai.networkError'), error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardContent className="p-4">
        <form onSubmit={save} className="space-y-4" data-testid="ai-roles-form">
          <p className="text-xs text-[var(--muted-foreground)]">{t('settings.aiModels.help')}</p>
          {roles.map((role) => (
            <div key={role} className="space-y-1.5">
              <label
                htmlFor={`ai-role-${role}`}
                className="text-sm font-medium text-[var(--foreground)]"
              >
                {t(LABELS[role].label)}
              </label>
              <Input
                id={`ai-role-${role}`}
                value={values[role] ?? ''}
                disabled={busy}
                onChange={(e) => setValues({ ...values, [role]: e.target.value })}
                placeholder={t('settings.aiModels.default', { model: fallback })}
                list={`ai-role-${role}-suggestions`}
                maxLength={100}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="min-h-11"
              />
              <datalist id={`ai-role-${role}-suggestions`}>
                {suggestionsForRole(provider, role).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </datalist>
              <p className="text-xs text-[var(--muted-foreground)]">{t(LABELS[role].hint)}</p>
            </div>
          ))}

          {message && (
            <p
              role={message.error ? 'alert' : 'status'}
              className={`text-xs ${message.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}`}
            >
              {message.text}
            </p>
          )}

          <Button type="submit" disabled={busy} className="min-h-11">
            {busy ? t('settings.aiModels.saving') : t('settings.aiModels.save')}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
