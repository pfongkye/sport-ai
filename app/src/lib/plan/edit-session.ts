import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { applyEditableUpcoming, isEditableUpcoming } from './session-guard'

export const SESSION_SPORTS = ['run', 'football', 'gym', 'cycle', 'other'] as const
export type SessionSport = (typeof SESSION_SPORTS)[number]

/** Same limits as the coach's adjustUpcomingSessions tool (lib/plan/adjust.ts). */
export const MAX_TITLE_LENGTH = 60
export const MAX_DESCRIPTION_LENGTH = 500

/** What the athlete may change by hand. A key that is absent stays as it is; null or blank clears it. */
export interface SessionEdit {
  title?: string | null
  description?: string | null
  sportType?: SessionSport
}

export type ParsedEdit = { ok: true; edit: SessionEdit } | { ok: false; error: string }

/** Validate an untrusted request body. Nothing is clamped: a too long text is refused. */
export function parseSessionEdit(body: unknown): ParsedEdit {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Body must be a JSON object.' }
  }
  const b = body as Record<string, unknown>
  const edit: SessionEdit = {}

  const text = (key: 'title' | 'description', max: number): string | null | undefined | 'invalid' => {
    if (!(key in b)) return undefined
    const v = b[key]
    if (v === null) return null
    if (typeof v !== 'string') return 'invalid'
    const trimmed = v.trim()
    if (trimmed.length > max) return 'invalid'
    return trimmed === '' ? null : trimmed
  }

  const title = text('title', MAX_TITLE_LENGTH)
  if (title === 'invalid') return { ok: false, error: `title must be text of at most ${MAX_TITLE_LENGTH} characters.` }
  if (title !== undefined) edit.title = title

  const description = text('description', MAX_DESCRIPTION_LENGTH)
  if (description === 'invalid') {
    return { ok: false, error: `description must be text of at most ${MAX_DESCRIPTION_LENGTH} characters.` }
  }
  if (description !== undefined) edit.description = description

  if ('sportType' in b) {
    if (typeof b.sportType !== 'string' || !(SESSION_SPORTS as readonly string[]).includes(b.sportType)) {
      return { ok: false, error: `sportType must be one of: ${SESSION_SPORTS.join(', ')}.` }
    }
    edit.sportType = b.sportType as SessionSport
  }

  if (Object.keys(edit).length === 0) return { ok: false, error: 'Nothing to change.' }
  return { ok: true, edit }
}

export type EditSessionResult =
  | {
      ok: true
      sessionId: string
      sportType: SessionSport
      title: string | null
      description: string | null
    }
  | { ok: false; status: 400 | 404 | 409; error: string }

/**
 * Edit the title, description and sport of ONE planned session owned by the caller.
 * Only upcoming sessions that are pending or moved and not completed (the shared guard, re-checked
 * inside the UPDATE). The title is stored in `session_type`, the column the card already shows as
 * its heading (blank falls back to the sport name). Status, date, targets and ai_notes are untouched.
 */
export async function editSession(
  supabase: SupabaseClient<Database>,
  userId: string,
  sessionId: string,
  input: unknown,
  today: string
): Promise<EditSessionResult> {
  const parsed = parseSessionEdit(input)
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error }
  const { edit } = parsed

  const { data: session } = await supabase
    .from('planned_sessions')
    .select('id, scheduled_date, status, completed_activity_id')
    .eq('id', sessionId)
    .eq('user_id', userId)
    .maybeSingle()
  if (!session) return { ok: false, status: 404, error: 'Session not found.' }
  if (!isEditableUpcoming(session, today)) {
    return {
      ok: false,
      status: 409,
      error: 'Only upcoming sessions that are not completed or skipped can be edited.',
    }
  }

  const update: Database['public']['Tables']['planned_sessions']['Update'] = {}
  if (edit.title !== undefined) update.session_type = edit.title
  if (edit.description !== undefined) update.description = edit.description
  if (edit.sportType !== undefined) update.sport_type = edit.sportType

  // The guard is part of the statement so a concurrent change cannot slip past.
  const { data: updated, error } = await applyEditableUpcoming(
    supabase.from('planned_sessions').update(update).eq('id', sessionId).eq('user_id', userId),
    today
  )
    .select('id, sport_type, session_type, description')
    .maybeSingle()
  if (error) return { ok: false, status: 409, error: 'Could not save the session.' }
  if (!updated) return { ok: false, status: 409, error: 'The session changed and can no longer be edited.' }
  return {
    ok: true,
    sessionId,
    sportType: updated.sport_type,
    title: updated.session_type,
    description: updated.description,
  }
}
