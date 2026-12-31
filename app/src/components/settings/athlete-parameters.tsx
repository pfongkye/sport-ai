import { createClient } from '@/lib/supabase/server'
import { getT } from '@/lib/i18n/server'
import { loadAthleteSettings } from '@/lib/athlete/settings-data'
import { isoDateInTz } from '@/lib/athlete/today'
import { HrZonesTable } from '@/components/athlete/hr-zones-table'
import { AthleteConsent } from './athlete-consent'
import { AthleteGenderForm } from './athlete-gender'
import { AthleteMetricsForm } from './athlete-metrics-form'

/**
 * "Athlete parameters" section of the settings page (spec athlete-profile-body-map, Req 1, 2, 7, 9).
 * Server component: it reads the values with the signed-in client and renders the static parts (the
 * HR zones table and the recommendation note). The consent, gender and measurement forms are client
 * components; each calls `router.refresh()` after a save so this tree is read again.
 */
export async function AthleteParameters({ userId }: { userId: string }) {
  const { t, locale } = await getT()
  const supabase = await createClient()
  const data = await loadAthleteSettings(supabase, userId, await isoDateInTz())

  return (
    <section className="space-y-3" aria-labelledby="athlete-parameters-title" data-testid="athlete-parameters">
      <h2
        id="athlete-parameters-title"
        className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide"
      >
        {t('athleteSettings.title')}
      </h2>
      {data ? (
        <div className="space-y-4">
          <p className="text-xs text-[var(--muted-foreground)]">{t('athleteSettings.intro')}</p>
          <AthleteConsent consents={data.consents} />
          <AthleteGenderForm initial={{ gender: data.gender, calcConstant: data.calcConstant }} />
          <AthleteMetricsForm
            metrics={data.metrics}
            observedMaxHr={data.observedMaxHr}
            healthConsent={data.consents.health_data !== null}
          />
          <HrZonesTable
            maxHr={data.metrics.max_hr?.value ?? null}
            restingHr={data.metrics.resting_hr?.value ?? null}
            locale={locale}
          />
        </div>
      ) : (
        <p className="text-sm text-[var(--muted-foreground)]">{t('athleteSettings.unavailable')}</p>
      )}
    </section>
  )
}
