import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { OnboardingForm } from './onboarding-form'
import { getT } from '@/lib/i18n/server'
import { BrandLogo } from '@/components/layout/brand-logo'

export async function generateMetadata() {
  const { t } = await getT()
  return { title: t('onboarding.metaTitle') }
}

export default async function OnboardingPage() {
  const { t } = await getT()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('display_name, primary_goal')
    .eq('id', user.id)
    .single()

  // Already onboarded
  if (profile?.display_name && profile?.primary_goal) {
    redirect('/dashboard')
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4 py-12">
      <div className="w-full max-w-lg space-y-8">
        <div className="space-y-2">
          <BrandLogo size={112} className="mb-1" />
          <h1 className="text-2xl font-bold text-[var(--foreground)]">{t('onboarding.title')}</h1>
          <p className="text-sm text-[var(--muted-foreground)]">
            {t('onboarding.subtitle')}
          </p>
        </div>
        <OnboardingForm userId={user.id} />
      </div>
    </main>
  )
}
