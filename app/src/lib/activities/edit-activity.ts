import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { Database } from '@/types/database'
import { ACTIVITY_TITLE_MAX } from './title'

const SPORT_TYPES = ['run', 'football', 'gym', 'cycle', 'other'] as const

/** Blank text clears the column; a too long text is refused, never cut. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === null || v === '' ? null : v))

/**
 * What the athlete may change by hand. A key that is absent stays as it is; null clears a
 * nullable field. Nothing is clamped. `.strict()` refuses unknown keys (no mass assignment).
 */
export const activityEditSchema = z
  .object({
    title: text(ACTIVITY_TITLE_MAX),
    notes: text(4_000),
    sport_type: z.enum(SPORT_TYPES),
    started_at: z.string().datetime({ offset: true }).or(z.string().datetime()),
    rpe: z.number().min(1).max(10).nullable(),
    // Measured values: only editable on manual entries (imports keep what the device recorded).
    duration_s: z.number().int().min(1).max(86_400).nullable(),
    distance_m: z.number().min(1).max(1_000_000).nullable(),
    avg_hr_bpm: z.number().int().min(20).max(250).nullable(),
    max_hr_bpm: z.number().int().min(20).max(250).nullable(),
    calories_kcal: z.number().min(0).max(30_000).nullable(),
  })
  .partial()
  .strict()

export type ActivityEdit = z.infer<typeof activityEditSchema>

/** Fields that describe the activity itself and stay editable on imported activities. */
const ANY_SOURCE_KEYS = ['title', 'notes', 'sport_type', 'started_at', 'rpe'] as const

export type EditResult =
  | { ok: true; activity: Record<string, unknown> }
  | { ok: false; status: 400 | 404 | 500; error: string }

export async function editActivity(
  supabase: SupabaseClient<Database>,
  userId: string,
  id: string,
  body: unknown
): Promise<EditResult> {
  const parsed = activityEditSchema.safeParse(body)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const field = issue?.path?.[0]
    return {
      ok: false,
      status: 400,
      error: typeof field === 'string' ? `Invalid ${field}.` : 'Invalid activity edit.',
    }
  }
  const edit = parsed.data
  if (Object.keys(edit).length === 0) return { ok: false, status: 400, error: 'Nothing to change.' }

  const { data: current, error: readError } = await supabase
    .from('activities')
    .select('id, source, duration_s, distance_m, avg_pace_s_per_km')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()
  if (readError) return { ok: false, status: 500, error: readError.message }
  if (!current) return { ok: false, status: 404, error: 'Not found' }

  if (current.source !== 'manual') {
    const blocked = Object.keys(edit).filter((k) => !(ANY_SOURCE_KEYS as readonly string[]).includes(k))
    if (blocked.length) {
      return { ok: false, status: 400, error: `${blocked[0]} cannot be changed on an imported activity.` }
    }
  }

  const update: Record<string, unknown> = { ...edit }
  if (edit.started_at) update.started_at = new Date(edit.started_at).toISOString()
  // Keep the average pace consistent with the edited distance and time.
  if ('duration_s' in edit || 'distance_m' in edit) {
    const duration = 'duration_s' in edit ? edit.duration_s : current.duration_s
    const distance = 'distance_m' in edit ? edit.distance_m : current.distance_m
    update.avg_pace_s_per_km = duration && distance ? Math.round(duration / (distance / 1000)) : null
  }

  const { data, error } = await supabase
    .from('activities')
    .update(update)
    .eq('id', id)
    .eq('user_id', userId)
    .select('*')
    .maybeSingle()
  if (error) return { ok: false, status: 500, error: error.message }
  if (!data) return { ok: false, status: 404, error: 'Not found' }
  return { ok: true, activity: data as Record<string, unknown> }
}
