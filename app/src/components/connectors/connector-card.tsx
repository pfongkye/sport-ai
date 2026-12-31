'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { http } from '@/lib/http'
import { useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import { ConnectorImportPanel } from './connector-import-panel'

export interface ConnectorCardConnection {
  display_name: string | null
  last_synced_at: string | null
}

const BANNERS: Record<string, DictKey> = {
  connected: 'connectors.bannerConnected',
  denied: 'connectors.bannerDenied',
  invalid_state: 'connectors.bannerInvalidState',
  not_configured: 'connectors.bannerNotConfigured',
  error: 'connectors.bannerError',
}

/**
 * One Garmin / COROS card on the Connectors page: connect or disconnect and, once connected, the
 * import picker. `configured` comes from the server (client id and secret set in the env).
 * `initialStatus` is the ?status= value of the OAuth callback, shown once as a banner.
 */
export function ConnectorCard({
  id,
  name,
  mark,
  color,
  configured,
  initialConnection,
  initialStatus,
}: {
  id: 'garmin' | 'coros'
  name: string
  mark: string
  color: string
  configured: boolean
  initialConnection: ConnectorCardConnection | null
  initialStatus?: string
}) {
  const t = useT()
  const [connection, setConnection] = useState(initialConnection)
  const [disconnecting, setDisconnecting] = useState(false)
  const [banner, setBanner] = useState<string | null>(() => {
    const key = initialStatus ? BANNERS[initialStatus] : undefined
    return key ? t(key, { name }) : null
  })

  // Strip the one-time params from the URL so a refresh does not show the banner again.
  useEffect(() => {
    if (!initialStatus) return
    const url = new URL(window.location.href)
    url.searchParams.delete('connector')
    url.searchParams.delete('status')
    window.history.replaceState({}, '', url.toString())
  }, [initialStatus])

  async function disconnect() {
    setDisconnecting(true)
    try {
      const res = await http(`/api/integrations/${id}/disconnect`, { method: 'POST' })
      if (res.ok) {
        setConnection(null)
        setBanner(t('connectors.disconnected', { name }))
      }
    } finally {
      setDisconnecting(false)
    }
  }

  return (
    <Card data-testid={`connector-${id}`}>
      <CardHeader>
        <div className="flex items-center gap-2">
          <span
            aria-hidden
            className="inline-flex size-6 items-center justify-center rounded-md text-xs font-bold text-white"
            style={{ backgroundColor: color }}
          >
            {mark}
          </span>
          <CardTitle>{name}</CardTitle>
        </div>
        <CardDescription>{t(`connectors.${id}.description` as DictKey)}</CardDescription>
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
                {t('connectors.connectedAs')}{' '}
                <span className="font-medium">{connection.display_name || t('connectors.yourAccount', { name })}</span>
                {connection.last_synced_at && (
                  <span className="text-[var(--muted-foreground)]">
                    {' '}
                    · {t('connectors.lastSynced', { date: connection.last_synced_at.slice(0, 10) })}
                  </span>
                )}
              </p>
              <Button variant="outline" size="sm" onClick={disconnect} disabled={disconnecting}>
                {disconnecting ? t('connectors.disconnecting') : t('connectors.disconnect')}
              </Button>
            </div>
            <ConnectorImportPanel provider={id} name={name} />
          </>
        ) : configured ? (
          <Button asChild>
            <a href={`/api/integrations/${id}/connect`}>{t('connectors.connect', { name })}</a>
          </Button>
        ) : (
          <p className="text-sm text-[var(--muted-foreground)]" data-testid={`connector-${id}-unconfigured`}>
            {t('connectors.notConfigured', { name })}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
