'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { AthleteDialog } from '@/components/athlete/athlete-dialog'
import { http } from '@/lib/http'
import { useLocale, useT } from '@/lib/i18n/client'
import { formatDate } from '@/lib/utils'
import type { HealthConsent, HealthConsentKind } from '@/types/database'

type Message = { text: string; error: boolean }

/**
 * The two consents of Req 7.1 and 7.2, each with its own text, a grant button and a withdraw
 * button behind a confirmation dialog. Writes go through POST /api/athlete/consent.
 */
export function AthleteConsent({
  consents,
}: {
  consents: Record<HealthConsentKind, HealthConsent | null>
}) {
  const t = useT()
  const locale = useLocale()
  const router = useRouter()
  const [busy, setBusy] = useState<HealthConsentKind | null>(null)
  const [confirming, setConfirming] = useState<HealthConsentKind | null>(null)
  const [message, setMessage] = useState<Record<HealthConsentKind, Message | null>>({
    health_data: null,
    ai_share: null,
  })

  async function send(kind: HealthConsentKind, action: 'grant' | 'withdraw') {
    setBusy(kind)
    setMessage((m) => ({ ...m, [kind]: null }))
    try {
      const res = await http('/api/athlete/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, action }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string; deletedMetrics?: number }
      if (!res.ok) throw new Error(body.error ?? String(res.status))
      const text =
        action === 'grant'
          ? t('athleteSettings.consent.granted')
          : kind === 'health_data' && (body.deletedMetrics ?? 0) > 0
            ? t('athleteSettings.consent.withdrawnDeleted', { count: body.deletedMetrics ?? 0 })
            : t('athleteSettings.consent.withdrawn')
      setMessage((m) => ({ ...m, [kind]: { text, error: false } }))
      router.refresh()
    } catch (e) {
      const text = e instanceof Error && !/^\d+$/.test(e.message) ? e.message : t('api.athleteConsentFailed')
      setMessage((m) => ({ ...m, [kind]: { text, error: true } }))
    } finally {
      setBusy(null)
      setConfirming(null)
    }
  }

  function block(kind: HealthConsentKind) {
    const prefix = kind === 'health_data' ? 'health' : 'ai'
    const row = consents[kind]
    const msg = message[kind]
    return (
      <div className="space-y-2" data-testid={`consent-${kind}`}>
        <h4 className="text-sm font-medium text-[var(--foreground)]">
          {t(`athleteSettings.consent.${prefix}Title` as 'athleteSettings.consent.healthTitle')}
        </h4>
        <p className="text-sm text-[var(--muted-foreground)]">
          {t(`athleteSettings.consent.${prefix}Text` as 'athleteSettings.consent.healthText')}
        </p>
        {row ? (
          <div className="space-y-2">
            <p className="text-xs text-[var(--muted-foreground)]">
              {t(`athleteSettings.consent.${prefix}Active` as 'athleteSettings.consent.healthActive', {
                date: formatDate(row.granted_at, 'short', 'UTC', locale),
                version: row.version,
              })}
            </p>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 whitespace-normal text-left"
              disabled={busy !== null}
              onClick={() => setConfirming(kind)}
            >
              {t(`athleteSettings.consent.${prefix}Withdraw` as 'athleteSettings.consent.healthWithdraw')}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            className="min-h-11 whitespace-normal text-left"
            disabled={busy !== null}
            onClick={() => void send(kind, 'grant')}
          >
            {t(`athleteSettings.consent.${prefix}Grant` as 'athleteSettings.consent.healthGrant')}
          </Button>
        )}
        {msg && (
          <p
            role={msg.error ? 'alert' : 'status'}
            className={`text-xs ${msg.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}`}
          >
            {msg.text}
          </p>
        )}
      </div>
    )
  }

  const confirmPrefix = confirming === 'ai_share' ? 'ai' : 'health'
  return (
    <Card data-testid="athlete-consent">
      <CardContent className="space-y-5 p-4">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">
          {t('athleteSettings.consent.title')}
        </h3>
        {block('health_data')}
        <div className="border-t border-[var(--border)]" />
        {block('ai_share')}
      </CardContent>
      {confirming && (
        <AthleteDialog
          testId="withdraw-dialog"
          title={t(`athleteSettings.consent.${confirmPrefix}WithdrawTitle` as 'athleteSettings.consent.healthWithdrawTitle')}
          onClose={() => setConfirming(null)}
        >
          <p className="text-sm text-[var(--muted-foreground)]">
            {t(`athleteSettings.consent.${confirmPrefix}WithdrawBody` as 'athleteSettings.consent.healthWithdrawBody')}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              data-autofocus
              onClick={() => setConfirming(null)}
            >
              {t('athleteSettings.consent.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11 whitespace-normal"
              disabled={busy !== null}
              onClick={() => void send(confirming, 'withdraw')}
            >
              {t(`athleteSettings.consent.${confirmPrefix}WithdrawConfirm` as 'athleteSettings.consent.healthWithdrawConfirm')}
            </Button>
          </div>
        </AthleteDialog>
      )}
    </Card>
  )
}
