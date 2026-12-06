import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { StravaSettings } from '@/components/strava/strava-settings'
import { HomeLocationEditor } from '@/components/routes/home-location-editor'
import { Preferences } from '@/components/settings/preferences'
import { NutritionPreferences } from '@/components/settings/nutrition-preferences'
import { userNutritionPreferences } from '@/lib/ai/data/nutrition'
import { DEFAULT_PREFERENCES } from '@/lib/nutrition/types'
import { getT } from '@/lib/i18n/server'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT()
  return { title: t('settings.title') }
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ strava?: string }>
}) {
  const { strava } = await searchParams
  const { t } = await getT()
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { data: connection } = user
    ? await supabase
        .from('strava_connections')
        .select('athlete_firstname, athlete_lastname, athlete_username, last_synced_at')
        .eq('user_id', user.id)
        .maybeSingle()
    : { data: null }

  const { data: profile } = user
    ? await supabase
        .from('profiles')
        .select('home_lat, home_lng, home_label')
        .eq('id', user.id)
        .maybeSingle()
    : { data: null }

  const nutritionPrefs = user
    ? await userNutritionPreferences(supabase, user.id).catch(() => DEFAULT_PREFERENCES)
    : DEFAULT_PREFERENCES

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">{t('settings.title')}</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          {t('settings.subtitle')}
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
          {t('settings.preferences')}
        </h2>
        <Preferences />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
          {t('nutrition.prefs.title')}
        </h2>
        <NutritionPreferences initial={nutritionPrefs} />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
          {t('settings.integrations')}
        </h2>
        <StravaSettings initialConnection={connection ?? null} initialStatus={strava} />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
          {t('settings.location')}
        </h2>
        <HomeLocationEditor
          initial={{
            home_lat: profile?.home_lat ?? null,
            home_lng: profile?.home_lng ?? null,
            home_label: profile?.home_label ?? null,
          }}
        />
      </section>
    </div>
  )
}
