import type { Metadata } from 'next'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { StravaSettings } from '@/components/strava/strava-settings'
import { ConnectorCard } from '@/components/connectors/connector-card'
import { CONNECTORS } from '@/lib/integrations/connectors/registry'
import { listConnections } from '@/lib/integrations/connectors/tokens'
import { getT } from '@/lib/i18n/server'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT()
  return { title: t('connectors.title') }
}

/** Brand color and one-letter mark of each card. Plain text, no vendor logo files. */
const LOOK = {
  garmin: { mark: 'G', color: '#007CC3' },
  coros: { mark: 'C', color: '#E4002B' },
} as const

export default async function ConnectorsPage({
  searchParams,
}: {
  searchParams: Promise<{ strava?: string; connector?: string; status?: string }>
}) {
  const { strava, connector, status } = await searchParams
  const { t } = await getT()
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { data: stravaConnection } = user
    ? await supabase
        .from('strava_connections')
        .select('athlete_firstname, athlete_lastname, athlete_username, last_synced_at')
        .eq('user_id', user.id)
        .maybeSingle()
    : { data: null }
  const connections = user ? await listConnections(supabase, user.id).catch(() => []) : []

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-2xl">
      <div>
        <Link href="/settings" className="text-sm text-[var(--primary)] hover:underline">
          ← {t('connectors.back')}
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-[var(--foreground)]">{t('connectors.title')}</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">{t('connectors.subtitle')}</p>
      </div>

      {CONNECTORS.map((c) => (
        <ConnectorCard
          key={c.id}
          id={c.id}
          name={c.name}
          mark={LOOK[c.id].mark}
          color={LOOK[c.id].color}
          configured={c.isConfigured()}
          initialConnection={connections.find((x) => x.provider === c.id) ?? null}
          initialStatus={connector === c.id ? status : undefined}
        />
      ))}

      <StravaSettings initialConnection={stravaConnection ?? null} initialStatus={strava} />
    </div>
  )
}
