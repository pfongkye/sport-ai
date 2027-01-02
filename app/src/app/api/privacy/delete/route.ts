import { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { createClient } from '@/lib/supabase/server'
import { applyDelete, deleteRequestSchema } from '@/lib/privacy/delete'

export const runtime = 'nodejs'

/**
 * DELETE /api/privacy/delete
 * Body (one of):
 *   { scope: 'metric', metric: 'weight_kg' | 'resting_hr' | 'max_hr' | 'body_fat_pct', date?: 'YYYY-MM-DD' }
 *   { scope: 'profile', field: 'gender' | 'calc_constant' | 'date_of_birth' | 'height_cm' | 'weight_kg' }
 *   { scope: 'soreness', region?: <region id>, date?: 'YYYY-MM-DD' }   region_soreness rows, narrowed by region and date when given
 *   { scope: 'all' }   every athlete_metrics row, every region_soreness row, and the profile health fields
 * 200: { deleted: { metrics, soreness, profileFields }, consentsKept: true }
 *
 * `max_hr` and `all` also remove the stored max HR from old plan text and recaps (logged as counts).
 *
 * health_consents rows are never deleted here. They are the record that consent was given
 * (GDPR Art. 7(1)), `authenticated` has no DELETE on them, and they go with the account
 * (ON DELETE CASCADE). Withdrawing consent is a separate endpoint.
 *
 * Logs carry the user id, scope and counts only (Req 7.6), never values, dates or the body.
 */
export async function DELETE(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return apiError('api.privacyDeleteInvalid', 400)
  }
  const parsed = deleteRequestSchema.safeParse(raw)
  if (!parsed.success) return apiError('api.privacyDeleteInvalid', 400)

  const result = await applyDelete(supabase, user.id, parsed.data)
  if (!result.ok) {
    console.error('[privacy/delete] failed', {
      userId: user.id,
      scope: parsed.data.scope,
      code: result.code,
    })
    return apiError('api.privacyDeleteFailed', 500)
  }

  console.info('[privacy/delete] ok', {
    userId: user.id,
    scope: parsed.data.scope,
    metrics: result.counts.metrics,
    soreness: result.counts.soreness,
    profileFields: result.counts.profileFields,
    planSessions: result.scrubbed?.sessions ?? 0,
    planRecaps: result.scrubbed?.plans ?? 0,
  })
  return NextResponse.json({ deleted: result.counts, consentsKept: true })
}
