import type { Metadata } from 'next'
import { requireAdminPage } from '@/lib/admin/guard'
import { allowListView, globalAiCap, globalKeys, limitsStatus, listAthletes } from '@/lib/admin/data'
import { invalidateDefaultModels, primeDefaultModels } from '@/lib/ai/default-models'
import { primeSystemKeys, invalidateSystemKeys } from '@/lib/ai/system-keys'
import { GlobalKeys } from '@/components/admin/global-keys'
import { DefaultModels } from '@/components/admin/default-models'
import { HealthView } from '@/components/admin/health-view'
import { loadStravaHealth, loadWeeklyHealth } from '@/lib/admin/health'
import { AiLimits } from '@/components/admin/ai-limits'
import { AllowList } from '@/components/admin/allow-list'
import { AthleteAccessList } from '@/components/admin/athlete-access'
import { getT } from '@/lib/i18n/server'

export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT()
  return { title: t('admin.title') }
}

export default async function AdminPage() {
  await requireAdminPage()
  const { t, locale } = await getT()
  invalidateSystemKeys()
  await primeSystemKeys()
  invalidateDefaultModels()
  const defaultModels = await primeDefaultModels()
  const [athletes, allowList, aiCap, limits, weekly, strava] = await Promise.all([
    listAthletes().catch(() => []),
    allowListView(),
    globalAiCap(),
    limitsStatus(),
    loadWeeklyHealth(),
    loadStravaHealth(),
  ])

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">{t('admin.title')}</h1>
        <p className="text-sm text-[var(--muted-foreground)] mt-1">{t('admin.subtitle')}</p>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">{t('admin.keys.title')}</h2>
        <GlobalKeys initial={globalKeys()} />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">{t('admin.health.title')}</h2>
        <HealthView weekly={weekly} strava={strava} locale={locale} />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">{t('admin.allow.title')}</h2>
        <AllowList initial={allowList} />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">{t('admin.models.title')}</h2>
        <DefaultModels initial={defaultModels} />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">{t('admin.limits.title')}</h2>
        <AiLimits initialCap={aiCap} status={limits} />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">{t('admin.access.title')}</h2>
        <AthleteAccessList initial={athletes} />
      </section>
    </div>
  )
}
