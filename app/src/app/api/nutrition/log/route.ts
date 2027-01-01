import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { requireFeature } from '@/lib/features/guard'
import { apiError, apiLocale } from '@/lib/i18n/api-error'
import { TZ_COOKIE } from '@/lib/plan/timezone'
import { isIsoDate } from '@/lib/plan/dates'
import { getAthleteToday } from '@/lib/plan/session-guard'
import { fuelingContext, intakeForDay, intakeVsTarget } from '@/lib/nutrition/service'
import { confirmBodySchema, deleteMealLog, saveMealLog } from '@/lib/nutrition/meal-log'
import { sumMacros } from '@/lib/nutrition/food-composition'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function authed() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return { supabase, user }
}

/**
 * POST /api/nutrition/log  { items: [{name, grams, confidence?}], meal_type?, date?, source?, notes? }
 * Saves the athlete's confirmed meal. Macros are recomputed here from the food table: any macros or
 * kcal in the request are ignored.
 */
export async function POST(request: Request) {
  const { supabase, user } = await authed()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  let json: unknown
  try {
    json = await request.json()
  } catch {
    return apiError('api.nutritionInvalid', 400)
  }
  const parsed = confirmBodySchema.safeParse(json)
  if (!parsed.success || (parsed.data.date !== undefined && !isIsoDate(parsed.data.date))) {
    return apiError('api.nutritionInvalid', 400)
  }
  const body = parsed.data

  try {
    const tz = (await cookies()).get(TZ_COOKIE)?.value ?? null
    const localDate = body.date ?? (await getAthleteToday(supabase, user.id, new Date(), tz))
    const { log, items } = await saveMealLog(supabase, user.id, {
      items: body.items,
      mealType: body.meal_type,
      localDate,
      source: body.source,
      notes: body.notes,
    })
    return NextResponse.json({ log, items, totals: sumMacros(items) }, { status: 201 })
  } catch (e) {
    console.error('[nutrition/log POST]', e)
    return apiError('api.nutritionFailed', 500)
  }
}

/**
 * GET /api/nutrition/log?date=YYYY-MM-DD
 * The day's confirmed meals, their totals and the intake versus the day's targets (daily and per slot).
 */
export async function GET(request: Request) {
  const { supabase, user } = await authed()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  const date = new URL(request.url).searchParams.get('date')
  if (date !== null && !isIsoDate(date)) return apiError('api.nutritionInvalid', 400)

  try {
    const tz = (await cookies()).get(TZ_COOKIE)?.value ?? null
    const f = await fuelingContext(supabase, user.id, tz, date ?? undefined, { locale: await apiLocale() })
    const intake = await intakeForDay(supabase, user.id, f.date)
    return NextResponse.json({
      date: f.date,
      logs: intake.logs,
      totals: intake.total,
      progress: intakeVsTarget(f, intake),
    })
  } catch (e) {
    console.error('[nutrition/log GET]', e)
    return apiError('api.nutritionFailed', 500)
  }
}

/** DELETE /api/nutrition/log?id=<uuid> removes one of the user's meal logs. */
export async function DELETE(request: Request) {
  const { supabase, user } = await authed()
  if (!user) return apiError('api.unauthorized', 401)
  const off = await requireFeature('nutrition', user.email)
  if (off) return off

  const id = new URL(request.url).searchParams.get('id')
  if (!id || !UUID.test(id)) return apiError('api.nutritionInvalid', 400)

  try {
    if (!(await deleteMealLog(supabase, user.id, id))) return apiError('api.nutritionLogNotFound', 404)
    return NextResponse.json({ id, deleted: true })
  } catch (e) {
    console.error('[nutrition/log DELETE]', e)
    return apiError('api.nutritionFailed', 500)
  }
}
