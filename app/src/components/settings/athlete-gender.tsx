'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import type { AthleteGender, CalcConstant } from '@/types/database'

const selectClass =
  'min-h-11 w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50'

const GENDERS: readonly AthleteGender[] = ['female', 'male', 'other', 'unspecified']

/** Gender and, for Other or Prefer not to say, the Mifflin-St Jeor constant (Req 1.2, 1.3). PATCH /api/profile/gender. */
export function AthleteGenderForm({
  initial,
}: {
  initial: { gender: AthleteGender | null; calcConstant: CalcConstant | null }
}) {
  const t = useT()
  const router = useRouter()
  const [gender, setGender] = useState<AthleteGender | ''>(initial.gender ?? '')
  const [constant, setConstant] = useState<CalcConstant | ''>(initial.calcConstant ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Message | null>(null)
  const constantAllowed = gender === 'other' || gender === 'unspecified'

  async function save() {
    setBusy(true)
    setMessage(null)
    try {
      const res = await http('/api/profile/gender', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gender: gender || null,
          calcConstant: constantAllowed && constant ? constant : null,
        }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(body.error ?? t('api.genderSaveFailed'))
      if (!constantAllowed) setConstant('')
      setMessage({ text: t('athleteSettings.gender.saved'), error: false })
      router.refresh()
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : t('api.genderSaveFailed'), error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card data-testid="athlete-gender">
      <CardContent className="space-y-3 p-4">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">{t('athleteSettings.gender.title')}</h3>
        <p id="athlete-gender-help" className="text-xs text-[var(--muted-foreground)]">
          {t('athleteSettings.gender.help')}
        </p>
        <div className="space-y-1.5">
          <label htmlFor="athlete-gender" className="text-sm font-medium text-[var(--foreground)]">
            {t('athleteSettings.gender.label')}
          </label>
          <select
            id="athlete-gender"
            aria-describedby="athlete-gender-help"
            className={selectClass}
            value={gender}
            onChange={(e) => {
              const next = e.target.value as AthleteGender | ''
              setGender(next)
              if (next !== 'other' && next !== 'unspecified') setConstant('')
            }}
          >
            <option value="">{t('athleteSettings.gender.notSet')}</option>
            {GENDERS.map((g) => (
              <option key={g} value={g}>
                {t(`athleteSettings.gender.${g}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="athlete-calc-constant" className="text-sm font-medium text-[var(--foreground)]">
            {t('athleteSettings.gender.constantLabel')}
          </label>
          <select
            id="athlete-calc-constant"
            aria-describedby="athlete-constant-help"
            className={selectClass}
            disabled={!constantAllowed}
            value={constantAllowed ? constant : ''}
            onChange={(e) => setConstant(e.target.value as CalcConstant | '')}
          >
            <option value="">{t('athleteSettings.gender.constantNone')}</option>
            <option value="female">{t('athleteSettings.gender.constantFemale')}</option>
            <option value="male">{t('athleteSettings.gender.constantMale')}</option>
          </select>
          <p id="athlete-constant-help" className="text-xs text-[var(--muted-foreground)]">
            {t('athleteSettings.gender.constantHelp')}
          </p>
        </div>
        <Button type="button" className="min-h-11" disabled={busy} onClick={() => void save()}>
          {t('athleteSettings.gender.save')}
        </Button>
        {message && (
          <p
            role={message.error ? 'alert' : 'status'}
            className={`text-xs ${message.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}`}
          >
            {message.text}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

type Message = { text: string; error: boolean }
