import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { apiError } from '@/lib/i18n/api-error'
import { normalizeGoal, setPrimaryGoal } from '@/lib/profile/goal'

export const runtime = 'nodejs'

/**
 * PATCH /api/profile/goal
 * Body: { goal: string }  (an empty string clears the goal)
 * Saves the goal on the caller's own profile. The user id comes from the session, never the body.
 */
export async function PATCH(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { goal?: unknown }
  try {
    body = (await request.json()) as { goal?: unknown }
  } catch {
    return apiError('api.goalInvalid', 400)
  }

  const parsed = normalizeGoal(body?.goal)
  if (!parsed.ok) return apiError(parsed.key, 400)

  const result = await setPrimaryGoal(supabase, user.id, parsed.goal)
  if (!result.ok) return apiError(result.key, result.status)
  return NextResponse.json({ goal: result.goal })
}
