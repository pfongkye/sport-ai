import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { addDays } from '@/lib/plan/dates'
import type { CheckinInput } from './parse'

export type DailyCheckin = Database['public']['Tables']['daily_checkins']['Row']

const COLUMNS = 'user_id, date, mood, energy, soreness, sleep_h, notes, created_at, updated_at'

/** Insert or replace the athlete's check-in for `input.date` (one row per user and day). */
export async function upsertCheckin(
  supabase: SupabaseClient<Database>,
  userId: string,
  input: CheckinInput
): Promise<{ data: DailyCheckin | null; error: { message: string } | null }> {
  const { data, error } = await supabase
    .from('daily_checkins')
    .upsert(
      { user_id: userId, ...input, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,date' }
    )
    .select(COLUMNS)
    .single()
  return { data: (data as DailyCheckin | null) ?? null, error }
}

/** The last `days` days of check-ins up to and including `today`, newest first. */
export async function loadRecentCheckins(
  supabase: SupabaseClient<Database>,
  userId: string,
  today: string,
  days = 7
): Promise<DailyCheckin[]> {
  const { data } = await supabase
    .from('daily_checkins')
    .select(COLUMNS)
    .eq('user_id', userId)
    .gte('date', addDays(today, -(days - 1)))
    .lte('date', today)
    .order('date', { ascending: false })
  return (data as DailyCheckin[] | null) ?? []
}
