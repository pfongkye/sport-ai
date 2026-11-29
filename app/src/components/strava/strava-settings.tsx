'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import type { TFunction } from '@/lib/i18n/translate'
import { StravaImportPanel } from './strava-import-panel'

const StravaMark = (
  <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
    <path
      fill="#FC4C02"
      d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169"
    />
  </svg>
)

interface StravaConnection {
  athlete_firstname: string | null
  athlete_lastname: string | null
  athlete_username: string | null
  last_synced_at: string | null
}

/** Map the ?strava= callback status to a one-time banner message. */
function statusBanner(status: string | undefined, t: TFunction): string | null {
  if (!status) return null
  const messages: Record<string, string> = {
    connected: t('strava.bannerConnected'),
    denied: t('strava.bannerDenied'),
    invalid_state: t('strava.bannerInvalidState'),
    athlete_limit: t('strava.bannerAthleteLimit'),
    error: t('strava.bannerError'),
  }
  return messages[status] ?? null
}

/**
 * Settings → Integrations → Strava.
 * Shows connect/disconnect and, when connected, the import picker.
 *
 * `initialConnection` is read server-side; `initialStatus` comes from the
 * ?strava= query param set by the OAuth callback so we can surface a one-time
 * banner (connected / denied / error).
 */
export function StravaSettings({
  initialConnection,
  initialStatus,
}: {
  initialConnection: StravaConnection | null
  initialStatus?: string
}) {
  const t = useT()
  // Derive the one-time banner from the ?strava= status at first render — no
  // effect-driven setState needed (the value is known up front).
  const [connection, setConnection] = useState<StravaConnection | null>(initialConnection)
  const [disconnecting, setDisconnecting] = useState(false)
  const [banner, setBanner] = useState<string | null>(() => statusBanner(initialStatus, t))

  // Side-effect only (no setState): strip the ?strava= param from the URL so a
  // refresh doesn't re-show the banner.
  useEffect(() => {
    if (!initialStatus) return
    const url = new URL(window.location.href)
    url.searchParams.delete('strava')
    window.history.replaceState({}, '', url.toString())
  }, [initialStatus])

  async function disconnect() {
    setDisconnecting(true)
    try {
      const res = await http('/api/integrations/strava/disconnect', { method: 'POST' })
      if (res.ok) {
        setConnection(null)
        setBanner(t('strava.disconnected'))
      }
    } finally {
      setDisconnecting(false)
    }
  }

  const athleteName = connection
    ? [connection.athlete_firstname, connection.athlete_lastname].filter(Boolean).join(' ') ||
      connection.athlete_username ||
      t('strava.yourAccount')
    : null

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          {StravaMark}
          <CardTitle>Strava</CardTitle>
        </div>
        <CardDescription>
          {t('strava.description')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {banner && (
          <div
            role="status"
            className="text-sm text-[var(--foreground)] bg-[var(--muted)] border border-[var(--border)] rounded-md px-3 py-2"
          >
            {banner}
          </div>
        )}

        {connection ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm">
                {t('strava.connectedAs')} <span className="font-medium">{athleteName}</span>
                {connection.last_synced_at && (
                  <span className="text-[var(--muted-foreground)]">
                    {' '}
                    · {t('strava.lastSynced', { date: connection.last_synced_at.slice(0, 10) })}
                  </span>
                )}
              </p>
              <Button variant="outline" size="sm" onClick={disconnect} disabled={disconnecting}>
                {disconnecting ? t('strava.disconnecting') : t('strava.disconnect')}
              </Button>
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">
              {t('strava.wrongAccountPre')}{' '}
              <a
                href="https://www.strava.com/logout"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--foreground)]"
              >
                {t('strava.logOut')}
              </a>{' '}
              {t('strava.wrongAccountPost')}
            </p>
            <StravaImportPanel />
          </>
        ) : (
          <div className="space-y-2">
            <Button asChild>
              <a href="/api/integrations/strava/connect">{t('strava.connect')}</a>
            </Button>
            <p className="text-xs text-[var(--muted-foreground)]">
              {t('strava.connectHelpPre')}{' '}
              <a
                href="https://www.strava.com/logout"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[var(--foreground)]"
              >
                {t('strava.logOut')}
              </a>{' '}
              {t('strava.connectHelpPost')}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
