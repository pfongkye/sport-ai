import { notFound } from 'next/navigation'
import { getT } from '@/lib/i18n/server'
import { CompareView } from '@/components/activities/compare-view'
import { MAX_COMPARE_RUNS, MIN_COMPARE_RUNS } from '@/lib/activities/compare/types'
import type { Metadata } from 'next'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT()
  return { title: t('compare.pageTitle') }
}

/**
 * /activities/compare?ids=<reference>,<b>,<c>: shareable comparison of 2 to 6 of the athlete's runs.
 * The first id is the reference. The ids are checked here; the data comes from GET /api/activities/compare
 * (which checks ownership with the athlete's session), so no model is ever involved. The (app) layout already requires a session.
 */
export default async function CompareRunsPage({ searchParams }: { searchParams: Promise<{ ids?: string | string[] }> }) {
  const { ids: raw } = await searchParams
  const text = Array.isArray(raw) ? raw.join(',') : (raw ?? '')
  const ids = [...new Set(text.split(',').map((x) => x.trim()).filter(Boolean))]
  if (ids.length < MIN_COMPARE_RUNS || ids.length > MAX_COMPARE_RUNS || ids.some((x) => !UUID.test(x))) notFound()
  return <CompareView ids={ids} />
}
