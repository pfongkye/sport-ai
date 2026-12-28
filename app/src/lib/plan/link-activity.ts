import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { dayBoundsEpoch, localDateInTz } from './dates'
import { resolveAthleteTimeZone } from './timezone'
import { EDITABLE_STATUSES } from './session-guard'

/**
 * After an activity is saved, link it to a same-day, same-sport editable (`pending`
 * or rescheduled `modified`, no completed activity yet) planned session of the
 * ACTIVE plan and mark that session `completed`
 * (spec Req 3.4). "Same day" is the athlete's local calendar day.
 *
 * Best-effort and NON-FATAL: never throws, returns the linked session id or
 * null. A failure here must never fail the activity save.
 */
export async function linkActivityToPlannedSession(
  supabase: SupabaseClient<Database>,
  userId: string,
  activity: { id: string; sportType: string; startedAt: string | Date },
  /** Request zone (browser `tz` cookie); wins over the stored setting when valid. */
  cookieTz?: string | null
): Promise<string | null> {
  try {
    const started = new Date(activity.startedAt)
    if (Number.isNaN(started.getTime())) return null

    const { data: settings } = await supabase
      .from('user_settings')
      .select('timezone')
      .eq('user_id', userId)
      .maybeSingle()
    const day = localDateInTz(
      started,
      resolveAthleteTimeZone({ cookieTz, settingsTz: settings?.timezone })
    )

    const { data: plan } = await supabase
      .from('training_plans')
      .select('id')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!plan) return null

    const { data: match } = await supabase
      .from('planned_sessions')
      .select('id')
      .eq('user_id', userId)
      .eq('plan_id', plan.id)
      .eq('scheduled_date', day)
      .eq('sport_type', activity.sportType as Database['public']['Tables']['planned_sessions']['Row']['sport_type'])
      .in('status', EDITABLE_STATUSES)
      .is('completed_activity_id', null)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (!match) return null

    const { data: updated } = await supabase
      .from('planned_sessions')
      .update({ status: 'completed', completed_activity_id: activity.id })
      .eq('id', match.id)
      .eq('user_id', userId)
      .in('status', EDITABLE_STATUSES)
      .is('completed_activity_id', null)
      .select('id')
      .maybeSingle()
    return updated?.id ?? null
  } catch (err) {
    console.warn('[plan/link-activity] skipped (non-fatal)', err)
    return null
  }
}

/**
 * Link the day's activities that were imported BEFORE a matching session existed
 * (for example the athlete changed a planned football session to a run after the
 * run was already synced). Linking normally runs only when an activity is first
 * saved, and a later Strava sync skips activities it already has, so without this
 * the run stays a separate card next to a session still marked planned.
 *
 * `date` is the athlete-local day in `tz`. Only activities that no session links to
 * yet are considered, earliest first; each goes through
 * {@link linkActivityToPlannedSession} (same sport, same day, editable session).
 * Best-effort and non-fatal like it. Returns the number of sessions linked.
 */
export async function relinkDayActivities(
  supabase: SupabaseClient<Database>,
  userId: string,
  date: string,
  tz: string
): Promise<number> {
  try {
    const [startSec, endSec] = dayBoundsEpoch(date, tz)
    const { data: acts } = await supabase
      .from('activities')
      .select('id, sport_type, started_at')
      .eq('user_id', userId)
      .gte('started_at', new Date(startSec * 1000).toISOString())
      .lte('started_at', new Date((endSec - 1) * 1000).toISOString())
      .order('started_at', { ascending: true })
    if (!acts?.length) return 0

    const { data: linkedRows } = await supabase
      .from('planned_sessions')
      .select('completed_activity_id')
      .eq('user_id', userId)
      .in('completed_activity_id', acts.map((a) => a.id))
    const linked = new Set((linkedRows ?? []).map((r) => r.completed_activity_id))

    let count = 0
    for (const a of acts) {
      if (linked.has(a.id)) continue
      const id = await linkActivityToPlannedSession(
        supabase,
        userId,
        { id: a.id, sportType: a.sport_type, startedAt: a.started_at },
        tz
      )
      if (id) count++
    }
    return count
  } catch (err) {
    console.warn('[plan/relink-day] skipped (non-fatal)', err)
    return 0
  }
}
