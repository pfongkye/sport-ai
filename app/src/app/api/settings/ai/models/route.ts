import { NextResponse } from 'next/server'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { resolveUserAISettings } from '@/lib/ai/provider'
import { ROLE_COLUMNS, rolesForFeatures, type AIRole } from '@/lib/ai/models'
import { enabledFeatures } from '@/lib/features/server'
import { parseRoleModelsInput, type RoleModels } from '@/lib/ai/settings-validation'
import { classifySaveError, logSafe, ROW_MISSING, type ClassifiedError } from '@/lib/ai/settings-errors'
import { apiError } from '@/lib/i18n/api-error'

export const runtime = 'nodejs'

/**
 * Optional model per role (coach, analyst, nutritionist, meal photo analysis, habits). A null role uses the
 * athlete's model from /api/settings/ai. Overrides always run on the saved provider and key.
 */

async function currentUser() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user
}

type Row = Partial<Record<(typeof ROLE_COLUMNS)[AIRole], string | null>> | null | undefined

function view(row: Row, roles: readonly AIRole[]): RoleModels {
  const out: RoleModels = {}
  for (const role of roles) out[role] = row?.[ROLE_COLUMNS[role]] ?? null
  return out
}

function failure(c: ClassifiedError, error: { code?: string | null; message?: string | null } | null) {
  console.error('[settings/ai/models] save failed', { code: c.code, pg: error?.code ?? null, message: logSafe(error?.message) })
  return apiError(c.messageKey, c.status, { code: c.code })
}

export async function GET() {
  const user = await currentUser()
  if (!user) return apiError('api.unauthorized', 401)
  const roles = rolesForFeatures(await enabledFeatures(user.email))
  const { settings } = await resolveUserAISettings(user.id, { applyAdminDefaults: false })
  return NextResponse.json({ models: view(settings, roles) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(request: Request) {
  const user = await currentUser()
  if (!user) return apiError('api.unauthorized', 401)

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return apiError('api.invalidJson', 400)
  }
  const { settings } = await resolveUserAISettings(user.id, { applyAdminDefaults: false })
  const roles = rolesForFeatures(await enabledFeatures(user.email))
  const input = parseRoleModelsInput(body, settings?.ai_provider ?? 'openai', roles)
  if (!input.ok) {
    // A role of a module this athlete does not have is not an invalid model, it does not exist for them.
    return roles.includes(input.role)
      ? apiError('api.aiInvalidRoleModel', 400, { code: 'invalid_model', role: input.role })
      : apiError('api.featureUnavailable', 404, { code: 'role_unavailable', role: input.role })
  }

  // Only the roles this athlete can see are written; saved overrides of other roles stay untouched.
  const update = {} as Record<(typeof ROLE_COLUMNS)[AIRole], string | null>
  for (const role of roles) update[ROLE_COLUMNS[role]] = input.models[role] ?? null

  const admin = await createAdminClient()
  const selected = roles.map((r) => ROLE_COLUMNS[r]).join(', ')
  const save = (row: object) => admin.from('user_settings').update(row).eq('user_id', user.id).select(selected).maybeSingle()
  // A model typed in a role field is the athlete's own choice, even when it is the default model: record it so
  // admin default models do not replace it. Blank fields are not a choice and change nothing here.
  const chose = roles.some((r) => input.models[r])
  let { data: saved, error } = await save(chose ? { ...update, ai_model_chosen: true } : update)
  if (chose && error && (error.code === '42703' || error.code === 'PGRST204')) ({ data: saved, error } = await save(update))
  if (error) return failure(classifySaveError(error, 'save'), error)
  if (!saved) return failure(ROW_MISSING, { code: null, message: 'no user_settings row' })
  return NextResponse.json({ models: view(saved as Row, roles) }, { headers: { 'Cache-Control': 'no-store' } })
}
