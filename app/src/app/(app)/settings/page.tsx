import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { StravaSettings } from '@/components/strava/strava-settings'
import { HomeLocationEditor } from '@/components/routes/home-location-editor'
import { Preferences } from '@/components/settings/preferences'
import { AthleteParameters } from '@/components/settings/athlete-parameters'
import { NutritionPreferences } from '@/components/settings/nutrition-preferences'
import { userNutritionPreferences } from '@/lib/ai/data/nutrition'
import { DEFAULT_PREFERENCES } from '@/lib/nutrition/types'
import { AIProviderSettings } from '@/components/settings/ai-provider-settings'
import { AIModelRoles } from '@/components/settings/ai-model-roles'
import { resolveUserAISettings, DEFAULT_MODELS } from '@/lib/ai/provider'
import { ROLE_COLUMNS, rolesForFeatures } from '@/lib/ai/models'
import { enabledFeatures } from '@/lib/features/server'
import { keyHint } from '@/lib/ai/settings-validation'
import { ThemeSelector } from '@/components/layout/theme-selector'
import Link from 'next/link'
import { isAdmin } from '@/lib/admin/admins'
import { getT } from '@/lib/i18n/server'
import { DeleteAccountSection } from '@/components/settings/delete-account-section'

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

  const features = await enabledFeatures(user?.email)
  const roles = rolesForFeatures(features)

  const nutritionPrefs = user && features.nutrition
    ? await userNutritionPreferences(supabase, user.id).catch(() => DEFAULT_PREFERENCES)
    : DEFAULT_PREFERENCES

  // The encrypted key never leaves the server: only whether one exists and its last 4 characters.
  const ai = user ? await resolveUserAISettings(user.id, { applyAdminDefaults: false }).catch(() => null) : null
  const aiProvider = ai?.settings?.ai_provider ?? 'openai'
  const aiView = {
    provider: aiProvider,
    model: ai?.settings?.ai_model ?? DEFAULT_MODELS[aiProvider],
    hasKey: !!ai?.settings?.ai_api_key_enc,
    keyHint: ai?.settings?.ai_api_key_enc ? keyHint(ai.userApiKey) : null,
  }

  const roleModels = Object.fromEntries(roles.map((r) => [r, ai?.settings?.[ROLE_COLUMNS[r]] ?? null]))

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">{t('settings.title')}</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">
          {t('settings.subtitle')}
        </p>
      </div>

      {isAdmin(user?.email) && (
        <Link
          href="/admin"
          className="flex min-h-11 items-center rounded-md border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm font-medium text-[var(--primary)] hover:bg-[var(--muted)]"
        >
          {t('settings.adminLink')}
        </Link>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
          {t('theme.title')}
        </h2>
        <ThemeSelector className="max-w-sm" />
        <p className="text-xs text-[var(--muted-foreground)]">{t('theme.help')}</p>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
          {t('settings.preferences')}
        </h2>
        <Preferences />
      </section>

      {user && <AthleteParameters userId={user.id} />}

      {features.nutrition && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
            {t('nutrition.prefs.title')}
          </h2>
          <NutritionPreferences initial={nutritionPrefs} />
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
          {t('settings.ai.title')}
        </h2>
        <AIProviderSettings initial={aiView} mealAnalysis={features.nutrition} />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
          {t('settings.aiModels.title')}
        </h2>
        <AIModelRoles key={`${aiProvider}:${aiView.model}`} initial={roleModels} roles={roles} provider={aiProvider} defaultModel={aiView.model} />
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

      {user && <DeleteAccountSection isAdmin={isAdmin(user.email)} />}
    </div>
  )
}
