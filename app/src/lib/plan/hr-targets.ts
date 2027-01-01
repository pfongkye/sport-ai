import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { loadRecapMaxHr } from '@/lib/athlete/recap-max-hr'
import { hrZoneRange, resolveRecapMaxHr } from '@/lib/ai/workflows/training-recap'
import type { ActivePlan } from './load-plan'

/**
 * The max HR the plan screen uses for its bpm ranges: the athlete's stored value, else Tanaka from
 * the date of birth, else null. It is read when the page renders and never saved with the plan, so
 * deleting the value or withdrawing a consent changes the next render. This is the athlete's own
 * screen: the `ai_share` consent does not apply. Nothing here goes to an AI provider.
 */
export async function loadDisplayMaxHr(
  supabase: SupabaseClient<Database>,
  userId: string,
  today: string
): Promise<number | null> {
  const [{ stored }, profile] = await Promise.all([
    loadRecapMaxHr(supabase, userId),
    supabase.from('profiles').select('date_of_birth').eq('id', userId).maybeSingle(),
  ])
  return resolveRecapMaxHr(stored, profile.data?.date_of_birth, today)?.bpm ?? null
}

/** `active` with a bpm range on each session that has a target zone. Pure. */
export function attachHrTargets(active: ActivePlan, maxHr: number | null): ActivePlan {
  if (maxHr == null) return active
  return {
    ...active,
    sessions: active.sessions.map((s) => {
      const r = s.target_hr_zone ? hrZoneRange(s.target_hr_zone, maxHr) : null
      return r ? { ...s, hr_target: { ...r, maxHr } } : s
    }),
  }
}
