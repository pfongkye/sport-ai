import { createClient } from '@/lib/supabase/server'
import { getT } from '@/lib/i18n/server'
import { ACTIVITIES_PAGE_SIZE, paginateRows } from '@/lib/activities/cursor'
import { ActivitiesView } from '@/components/activities/activities-view'
import type { Metadata } from 'next'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT()
  return { title: t('act.title') }
}

export default async function ActivitiesPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { data: activities } = await supabase
    .from('activities')
    .select(
      'id, sport_type, source, started_at, duration_s, distance_m, elevation_gain_m, avg_hr_bpm, avg_pace_s_per_km, avg_cadence_rpm, training_load, title, notes'
    )
    .eq('user_id', user!.id)
    .order('started_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(ACTIVITIES_PAGE_SIZE + 1) // one extra row tells whether another page exists

  const { rows, nextCursor } = paginateRows(activities ?? [], ACTIVITIES_PAGE_SIZE)

  return <ActivitiesView initialActivities={rows} initialNextCursor={nextCursor} />
}
