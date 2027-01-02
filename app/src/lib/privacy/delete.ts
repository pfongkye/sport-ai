import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { Database } from '@/types/database'
import { REGION_IDS } from '@/lib/body/regions'
import { scrubStoredMaxHr, type ScrubCounts } from '@/lib/plan/scrub-max-hr'

/** Metrics stored in `athlete_metrics` (035). Same values as its CHECK constraint. */
export const DELETABLE_METRICS = ['weight_kg', 'resting_hr', 'max_hr', 'body_fat_pct'] as const

/**
 * Profile columns the athlete can clear. gender and calc_constant are new in 035 and nullable.
 * date_of_birth, height_cm and weight_kg are nullable too and onboarding already treats them as
 * optional (empty input is stored as null), so clearing them leaves the profile valid.
 */
export const DELETABLE_PROFILE_FIELDS = [
  'gender',
  'calc_constant',
  'date_of_birth',
  'height_cm',
  'weight_kg',
] as const

/**
 * The profile columns that `all` clears: every health field, including date of birth, height and
 * weight (decision 2026-12-31). Until the athlete enters them again: plan generation and the
 * training recap get no age (they accept a null date of birth), and the nutrition page shows the
 * g/kg ranges with a prompt to add a weight (lib/nutrition/day-type.ts: no weight, no grams, no
 * default weight).
 */
export const ALL_PROFILE_FIELDS = DELETABLE_PROFILE_FIELDS

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
  })

/** Strict objects: unknown keys fail the parse. */
export const deleteRequestSchema = z.discriminatedUnion('scope', [
  z.strictObject({
    scope: z.literal('metric'),
    metric: z.enum(DELETABLE_METRICS),
    date: isoDate.optional(),
  }),
  z.strictObject({ scope: z.literal('profile'), field: z.enum(DELETABLE_PROFILE_FIELDS) }),
  z.strictObject({
    scope: z.literal('soreness'),
    region: z.enum(REGION_IDS as [string, ...string[]]).optional(),
    date: isoDate.optional(),
  }),
  z.strictObject({ scope: z.literal('all') }),
])

export type DeleteRequest = z.infer<typeof deleteRequestSchema>

export interface DeleteCounts {
  /** `athlete_metrics` rows removed. */
  metrics: number
  /** `region_soreness` rows removed (037). */
  soreness: number
  /** Profile fields set to null (0 when the profile row does not exist). */
  profileFields: number
}

export type DeleteResult =
  | {
      ok: true
      counts: DeleteCounts
      /** Plan rows rewritten by `scrubStoredMaxHr`; absent when the scope did not touch max HR. */
      scrubbed?: ScrubCounts
    }
  | { ok: false; code: string | null }

/**
 * Apply a validated delete request for `userId` with the caller's own client (RLS applies) and
 * an explicit user filter on top.
 *
 * `health_consents` is never touched: the rows are the record that consent was given
 * (GDPR Art. 7(1)), `authenticated` has no DELETE on them (035), and they are removed with the
 * account (ON DELETE CASCADE).
 *
 * A `max_hr` metric delete, and `all`, also run `scrubStoredMaxHr` (plan text and recap snapshots).
 *
 * Only `metric` (metrics) or `id` (soreness) is selected back from a delete, to count rows. No value is read.
 */
export async function applyDelete(
  supabase: SupabaseClient<Database>,
  userId: string,
  req: DeleteRequest
): Promise<DeleteResult> {
  const counts: DeleteCounts = { metrics: 0, soreness: 0, profileFields: 0 }
  let scrubbed: ScrubCounts | undefined

  if (req.scope === 'metric' || req.scope === 'all') {
    let q = supabase.from('athlete_metrics').delete().eq('user_id', userId)
    if (req.scope === 'metric') {
      q = q.eq('metric', req.metric)
      if (req.date) q = q.eq('date', req.date)
    }
    const { data, error } = await q.select('metric')
    if (error) return { ok: false, code: error.code ?? null }
    counts.metrics = data?.length ?? 0

    // Old plan text and recap snapshots still hold the stored max HR: remove it with the value.
    // A failure is reported so the athlete retries; the delete above and the scrub are idempotent.
    if (req.scope === 'all' || req.metric === 'max_hr') {
      const scrub = await scrubStoredMaxHr(supabase, userId)
      if (!scrub.ok) return { ok: false, code: scrub.code }
      scrubbed = scrub.counts
    }
  }

  if (req.scope === 'soreness' || req.scope === 'all') {
    let q = supabase.from('region_soreness').delete().eq('user_id', userId)
    if (req.scope === 'soreness') {
      if (req.region) q = q.eq('region', req.region)
      if (req.date) q = q.eq('local_date', req.date)
    }
    const { data, error } = await q.select('id')
    if (error) return { ok: false, code: error.code ?? null }
    counts.soreness = data?.length ?? 0
  }

  if (req.scope === 'profile' || req.scope === 'all') {
    const fields: readonly (typeof DELETABLE_PROFILE_FIELDS)[number][] =
      req.scope === 'profile' ? [req.field] : ALL_PROFILE_FIELDS
    const patch = Object.fromEntries(fields.map((f) => [f, null])) as Partial<
      Database['public']['Tables']['profiles']['Update']
    >
    const { data, error } = await supabase
      .from('profiles')
      .update(patch)
      .eq('id', userId)
      .select('id')
    if (error) return { ok: false, code: error.code ?? null }
    counts.profileFields = data && data.length > 0 ? fields.length : 0
  }

  return { ok: true, counts, ...(scrubbed ? { scrubbed } : {}) }
}
