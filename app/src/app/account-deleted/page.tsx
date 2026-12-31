import { getT } from '@/lib/i18n/server'
import { BrandLogo } from '@/components/layout/brand-logo'

export async function generateMetadata() {
  const { t } = await getT()
  return { title: t('accountDeleted.metaTitle'), description: t('accountDeleted.metaDescription') }
}

/**
 * Public confirmation shown after the athlete deleted their account. The session is already gone,
 * so nothing here reads account data. The language comes from the language cookie or the browser.
 */
export default async function AccountDeletedPage() {
  const { t } = await getT()

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4">
      <div className="w-full max-w-sm space-y-6 text-center">
        <BrandLogo size={176} className="mx-auto" />
        <h1 className="text-xl font-semibold text-[var(--foreground)]">{t('accountDeleted.title')}</h1>
        <p className="text-sm text-[var(--muted-foreground)]">{t('accountDeleted.body')}</p>
        <p className="text-sm text-[var(--muted-foreground)]">{t('accountDeleted.again')}</p>
        <a
          href="/login"
          className="inline-flex items-center justify-center rounded-md border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--muted)]"
        >
          {t('accountDeleted.toLogin')}
        </a>
      </div>
    </main>
  )
}
