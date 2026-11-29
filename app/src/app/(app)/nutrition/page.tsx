import type { Metadata } from 'next'
import { getT } from '@/lib/i18n/server'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT()
  return { title: t('nav.nutrition') }
}

export default async function NutritionPage() {
  const { t } = await getT()
  return (
    <div className="flex flex-col h-full p-4 md:p-6 items-center justify-center text-center">
      <p className="text-4xl mb-3" aria-hidden>🥗</p>
      <h1 className="text-xl font-bold text-[var(--foreground)]">{t('nav.nutrition')}</h1>
      <p className="text-sm text-[var(--muted-foreground)] mt-1 max-w-xs">
        {t('nutrition.soon')}
      </p>
    </div>
  )
}
