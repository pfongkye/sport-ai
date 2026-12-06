'use client'

import { useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import { ALLERGENS, DIETS, type DietaryPreferences } from '@/lib/nutrition/types'
import { cn } from '@/lib/utils'

const inputClass =
  'min-h-11 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]'

function ChipInput({
  id,
  label,
  placeholder,
  values,
  onChange,
}: {
  id: string
  label: string
  placeholder: string
  values: string[]
  onChange: (next: string[]) => void
}) {
  const t = useT()
  const [draft, setDraft] = useState('')
  function add() {
    const v = draft.trim().toLowerCase()
    if (v && v.length <= 40 && !values.includes(v) && values.length < 30) onChange([...values, v])
    setDraft('')
  }
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium text-[var(--foreground)]">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          value={draft}
          placeholder={placeholder}
          maxLength={40}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add()
            }
          }}
          className={inputClass}
        />
        <Button type="button" variant="outline" className="min-h-11" onClick={add}>
          {t('nutrition.prefs.add')}
        </Button>
      </div>
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {values.map((v) => (
            <li key={v}>
              <button
                type="button"
                aria-label={t('nutrition.prefs.remove', { item: v })}
                onClick={() => onChange(values.filter((x) => x !== v))}
                className="min-h-9 rounded-full bg-[var(--muted)] px-3 text-xs text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                {v} ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Diet, allergies (hard exclusion), dislikes and cuisines, saved through /api/nutrition/preferences. */
export function NutritionPreferences({ initial }: { initial: DietaryPreferences }) {
  const t = useT()
  const [prefs, setPrefs] = useState<DietaryPreferences>(initial)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)

  function toggleAllergen(a: string) {
    setPrefs((p) => ({
      ...p,
      allergies: p.allergies.includes(a) ? p.allergies.filter((x) => x !== a) : [...p.allergies, a],
    }))
  }

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      const res = await http('/api/nutrition/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prefs),
      })
      if (!res.ok) throw new Error(String(res.status))
      setMessage({ text: t('nutrition.prefs.saved'), error: false })
    } catch {
      setMessage({ text: t('nutrition.prefs.error'), error: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <p className="text-xs text-[var(--muted-foreground)]">{t('nutrition.prefs.help')}</p>

        <div className="space-y-1.5">
          <label htmlFor="nutrition-diet" className="text-sm font-medium text-[var(--foreground)]">
            {t('nutrition.prefs.diet')}
          </label>
          <select
            id="nutrition-diet"
            value={prefs.diet}
            onChange={(e) => setPrefs((p) => ({ ...p, diet: e.target.value as DietaryPreferences['diet'] }))}
            className="w-full min-h-11 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            {DIETS.map((d) => (
              <option key={d} value={d}>
                {t(`nutrition.diet.${d}` as DictKey)}
              </option>
            ))}
          </select>
        </div>

        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium text-[var(--foreground)]">{t('nutrition.prefs.allergies')}</legend>
          <div className="flex flex-wrap gap-2">
            {ALLERGENS.map((a) => {
              const on = prefs.allergies.includes(a)
              return (
                <label
                  key={a}
                  className={cn(
                    'flex min-h-9 cursor-pointer items-center rounded-full border px-3 text-xs',
                    'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--ring)]',
                    on
                      ? 'border-[var(--destructive)] bg-[var(--destructive)]/10 text-[var(--destructive)]'
                      : 'border-[var(--border)] text-[var(--foreground)]'
                  )}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={on}
                    onChange={() => toggleAllergen(a)}
                  />
                  {t(`nutrition.allergen.${a}` as DictKey)}
                </label>
              )
            })}
          </div>
        </fieldset>

        <ChipInput
          id="nutrition-dislikes"
          label={t('nutrition.prefs.dislikes')}
          placeholder={t('nutrition.prefs.dislikesPlaceholder')}
          values={prefs.dislikes}
          onChange={(dislikes) => setPrefs((p) => ({ ...p, dislikes }))}
        />
        <ChipInput
          id="nutrition-cuisines"
          label={t('nutrition.prefs.cuisines')}
          placeholder={t('nutrition.prefs.cuisinesPlaceholder')}
          values={prefs.cuisines}
          onChange={(cuisines) => setPrefs((p) => ({ ...p, cuisines }))}
        />

        <div className="space-y-2">
          <Button type="button" onClick={() => void save()} disabled={saving} className="min-h-11">
            {saving ? t('nutrition.prefs.saving') : t('nutrition.prefs.save')}
          </Button>
          {message && (
            <p
              role={message.error ? 'alert' : 'status'}
              className={cn('text-xs', message.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]')}
            >
              {message.text}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
