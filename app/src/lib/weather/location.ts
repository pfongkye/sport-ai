import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

export interface WeatherLocation {
  lat: number
  lng: number
  label: string | null
  source: 'home' | 'lastActivity'
}

const isCoord = (lat: unknown, lng: unknown): lat is number =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180

/**
 * Where to forecast for. Single seam so the location can later follow the route plan:
 * 1) profiles.home_lat/home_lng, 2) first GPS point of a recent activity (same rule as
 * routes/suggest), 3) null. Never throws: a failed lookup counts as "no location".
 */
export async function getWeatherLocation(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<WeatherLocation | null> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('home_lat, home_lng, home_label')
    .eq('id', userId)
    .maybeSingle()
  if (profile && isCoord(profile.home_lat, profile.home_lng)) {
    return {
      lat: profile.home_lat as number,
      lng: profile.home_lng as number,
      label: (profile.home_label as string | null) ?? null,
      source: 'home',
    }
  }

  const { data: activities } = await supabase
    .from('activities')
    .select('id')
    .eq('user_id', userId)
    .order('started_at', { ascending: false })
    .limit(10)
  for (const a of activities ?? []) {
    const { data: rows } = await supabase
      .from('activity_streams')
      .select('data')
      .eq('activity_id', a.id)
      .eq('user_id', userId)
      .eq('stream_type', 'latlng')
      .limit(1)
    // Stored latlng points are {t, v: [lat, lng]}.
    const first = (rows?.[0]?.data as Array<{ v: [number, number] }> | undefined)?.[0]?.v
    if (first && isCoord(first[0], first[1])) {
      return { lat: first[0], lng: first[1], label: null, source: 'lastActivity' }
    }
  }
  return null
}
