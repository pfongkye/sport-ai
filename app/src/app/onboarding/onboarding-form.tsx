'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import { cn } from '@/lib/utils'

const SPORTS = [
  { id: 'run', label: 'onboarding.sport.run' as DictKey, emoji: '🏃' },
  { id: 'football', label: 'onboarding.sport.football' as DictKey, emoji: '⚽' },
  { id: 'gym', label: 'onboarding.sport.gym' as DictKey, emoji: '🏋️' },
  { id: 'cycle', label: 'onboarding.sport.cycle' as DictKey, emoji: '🚴' },
]

const DAYS = [
  { id: 'monday', label: 'onboarding.day.monday' as DictKey },
  { id: 'tuesday', label: 'onboarding.day.tuesday' as DictKey },
  { id: 'wednesday', label: 'onboarding.day.wednesday' as DictKey },
  { id: 'thursday', label: 'onboarding.day.thursday' as DictKey },
  { id: 'friday', label: 'onboarding.day.friday' as DictKey },
  { id: 'saturday', label: 'onboarding.day.saturday' as DictKey },
  { id: 'sunday', label: 'onboarding.day.sunday' as DictKey },
]

interface OnboardingFormProps {
  userId: string
}

export function OnboardingForm({ userId }: OnboardingFormProps) {
  const router = useRouter()
  const t = useT()
  const supabase = createClient()

  const [step, setStep] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [form, setForm] = useState({
    displayName: '',
    dateOfBirth: '',
    weightKg: '',
    heightCm: '',
    primaryGoal: '',
    sportPrefs: ['run'] as string[],
    trainingDays: ['monday', 'wednesday', 'friday', 'saturday'] as string[],
  })

  function toggleSport(sport: string) {
    setForm((f) => ({
      ...f,
      sportPrefs: f.sportPrefs.includes(sport)
        ? f.sportPrefs.filter((s) => s !== sport)
        : [...f.sportPrefs, sport],
    }))
  }

  function toggleDay(day: string) {
    setForm((f) => ({
      ...f,
      trainingDays: f.trainingDays.includes(day)
        ? f.trainingDays.filter((d) => d !== day)
        : [...f.trainingDays, day],
    }))
  }

  async function handleSubmit() {
    if (!form.displayName.trim()) {
      setError(t('onboarding.errName'))
      return
    }
    if (!form.primaryGoal.trim()) {
      setError(t('onboarding.errGoal'))
      return
    }
    if (form.sportPrefs.length === 0) {
      setError(t('onboarding.errSport'))
      return
    }

    setLoading(true)
    setError(null)

    const { error: updateError } = await supabase
      .from('profiles')
      .update({
        display_name: form.displayName.trim(),
        date_of_birth: form.dateOfBirth || null,
        weight_kg: form.weightKg ? parseFloat(form.weightKg) : null,
        height_cm: form.heightCm ? parseFloat(form.heightCm) : null,
        primary_goal: form.primaryGoal.trim(),
        sport_prefs: form.sportPrefs,
        training_days: form.trainingDays,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId)

    if (updateError) {
      setError(t('onboarding.errSave'))
      setLoading(false)
      return
    }

    router.push('/dashboard')
  }

  return (
    <div className="space-y-6">
      {/* Step indicator */}
      <div className="flex items-center gap-2">
        {[1, 2].map((s) => (
          <div
            key={s}
            className={cn(
              'h-1.5 flex-1 rounded-full transition-colors',
              step >= s ? 'bg-[var(--primary)]' : 'bg-[var(--border)]'
            )}
          />
        ))}
      </div>

      {error && (
        <div role="alert" className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-md px-3 py-2">
          {error}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="displayName">{t('onboarding.name')}</Label>
            <Input
              id="displayName"
              placeholder={t('onboarding.namePlaceholder')}
              value={form.displayName}
              onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
              autoFocus
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="weightKg">{t('onboarding.weight')}</Label>
              <Input
                id="weightKg"
                type="number"
                placeholder="75"
                value={form.weightKg}
                onChange={(e) => setForm((f) => ({ ...f, weightKg: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="heightCm">{t('onboarding.height')}</Label>
              <Input
                id="heightCm"
                type="number"
                placeholder="178"
                value={form.heightCm}
                onChange={(e) => setForm((f) => ({ ...f, heightCm: e.target.value }))}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="dateOfBirth">{t('onboarding.dob')}</Label>
            <Input
              id="dateOfBirth"
              type="date"
              value={form.dateOfBirth}
              onChange={(e) => setForm((f) => ({ ...f, dateOfBirth: e.target.value }))}
            />
          </div>

          <div className="space-y-3">
            <Label>{t('onboarding.sports')}</Label>
            <div className="grid grid-cols-2 gap-2">
              {SPORTS.map((sport) => (
                <button
                  key={sport.id}
                  type="button"
                  onClick={() => toggleSport(sport.id)}
                  className={cn(
                    'flex items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors',
                    form.sportPrefs.includes(sport.id)
                      ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]'
                      : 'border-[var(--border)] hover:bg-[var(--muted)]'
                  )}
                  aria-pressed={form.sportPrefs.includes(sport.id)}
                >
                  <span aria-hidden>{sport.emoji}</span>
                  {t(sport.label)}
                </button>
              ))}
            </div>
          </div>

          <Button className="w-full" onClick={() => setStep(2)} disabled={!form.displayName.trim()}>
            {t('onboarding.next')}
          </Button>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="primaryGoal">{t('onboarding.goal')}</Label>
            <Input
              id="primaryGoal"
              placeholder={t('onboarding.goalPlaceholder')}
              value={form.primaryGoal}
              onChange={(e) => setForm((f) => ({ ...f, primaryGoal: e.target.value }))}
              autoFocus
            />
            <p className="text-xs text-[var(--muted-foreground)]">
              {t('onboarding.goalHelp')}
            </p>
          </div>

          <div className="space-y-3">
            <Label>{t('onboarding.days')}</Label>
            <div className="flex gap-1.5 flex-wrap">
              {DAYS.map((day) => (
                <button
                  key={day.id}
                  type="button"
                  onClick={() => toggleDay(day.id)}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                    form.trainingDays.includes(day.id)
                      ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]'
                      : 'border-[var(--border)] hover:bg-[var(--muted)]'
                  )}
                  aria-pressed={form.trainingDays.includes(day.id)}
                >
                  {t(day.label)}
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-3">
            <Button variant="outline" className="flex-1" onClick={() => setStep(1)}>
              {t('onboarding.back')}
            </Button>
            <Button
              className="flex-1"
              onClick={handleSubmit}
              disabled={loading || !form.primaryGoal.trim()}
            >
              {loading ? t('common.saving') : t('onboarding.start')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
