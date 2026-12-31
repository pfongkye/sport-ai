import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { apiError } from '@/lib/i18n/api-error'

export const runtime = 'nodejs'

const bodySchema = z
  .object({
    gender: z.enum(['female', 'male', 'other', 'unspecified']).nullable(),
    calcConstant: z.enum(['female', 'male']).nullable().optional(),
  })
  .strict()

/**
 * PATCH /api/profile/gender
 * Body `{ gender: 'female' | 'male' | 'other' | 'unspecified' | null, calcConstant?: 'female' | 'male' | null }`.
 * Saves `profiles.gender` and `profiles.calc_constant` of the signed-in athlete with the user client
 * (owner RLS); the id comes from the session. The constant is only kept when the gender is `other`
 * or `unspecified` (the CHECK in 035): another gender clears it, and sending a constant with it is a 400.
 * 200 `{ gender, calcConstant }` | 400 invalid body | 401 | 404 no profile row | 500.
 * Health values are never logged (Req 7.6): the log line carries the user id and the Postgres code.
 */
export async function PATCH(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return apiError('api.invalidJson', 400)
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) return apiError('api.genderInvalid', 400)
  const { gender } = parsed.data
  const allowsConstant = gender === 'other' || gender === 'unspecified'
  if (parsed.data.calcConstant && !allowsConstant) return apiError('api.genderConstantNotAllowed', 400)
  const calcConstant = allowsConstant ? (parsed.data.calcConstant ?? null) : null

  const { data, error } = await supabase
    .from('profiles')
    .update({ gender, calc_constant: calcConstant })
    .eq('id', user.id)
    .select('id')
  if (error) {
    console.error('[profile/gender] update failed', { userId: user.id, pg: error.code ?? null })
    return apiError('api.genderSaveFailed', 500)
  }
  if (!data || data.length === 0) return apiError('api.genderNotFound', 404)
  return NextResponse.json({ gender, calcConstant })
}
