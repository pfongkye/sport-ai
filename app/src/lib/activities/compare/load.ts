import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Units } from '@/types/database'
import { isLocale, resolveLocale, LANG_COOKIE, type Locale } from '@/lib/i18n/locales'
import { resolveAthleteTimeZone, tzFromCookieHeader } from '@/lib/plan/timezone'
import { listRecentRuns, loadRunSeries, resolveRun } from '@/lib/ai/analyst/load'
import { distanceMarginsM } from '@/lib/ai/analyst/search-margins'
import { MAX_COMPARE_RUNS, MIN_COMPARE_RUNS } from './types'
import type { CompareInput } from './build'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type LoadComparison =
  | { ok: true; inputs: CompareInput[] }
  | { ok: false; status: 400 | 404; error: string }

/**
 * Validate the ids and load the runs with their series. The first id is the reference (the run the
 * athlete came from) and stays first; the others keep the order given. Same refusals as the coach's
 * compareRuns: 2 to 6 different ids, all real runs of this athlete. Nothing is compared on a guess.
 */
export async function loadComparison(
  supabase: SupabaseClient<Database>,
  userId: string,
  rawIds: string[],
  tz: string
): Promise<LoadComparison> {
  const ids = [...new Set(rawIds.map((x) => x.trim()).filter(Boolean))]
  if (ids.length < MIN_COMPARE_RUNS) return { ok: false, status: 400, error: `Pick ${MIN_COMPARE_RUNS} to ${MAX_COMPARE_RUNS} different runs.` }
  if (ids.length > MAX_COMPARE_RUNS) return { ok: false, status: 400, error: `At most ${MAX_COMPARE_RUNS} runs can be compared at once.` }
  const bad = ids.filter((x) => !UUID.test(x))
  if (bad.length) return { ok: false, status: 400, error: 'Invalid run id.' }

  const found = await Promise.all(ids.map((id) => resolveRun(supabase, userId, { activityId: id }, tz)))
  if (found.some((f) => !f.ok)) return { ok: false, status: 404, error: 'Run not found.' }
  const runs = found.flatMap((f) => (f.ok ? [f.run] : []))
  const series = await Promise.all(runs.map((r) => loadRunSeries(supabase, userId, r.id)))
  return { ok: true, inputs: runs.map((run, i) => ({ run, series: series[i] })) }
}

export interface CompareSettings {
  units: Units
  locale: Locale
  tz: string
}

/** Units, language and time zone of the athlete: saved settings first, then the request (cookies, Accept-Language). */
export async function readCompareSettings(
  supabase: SupabaseClient<Database>,
  userId: string,
  request: Request
): Promise<CompareSettings> {
  const { data } = await supabase.from('user_settings').select('units, language, timezone').eq('user_id', userId).maybeSingle()
  const cookie = request.headers.get('cookie')
  const lang = cookie?.match(new RegExp(`(?:^|;\\s*)${LANG_COOKIE}=([^;]+)`))?.[1]
  const locale = resolveLocale({
    preference: isLocale(data?.language) ? data?.language : null,
    cookie: lang,
    acceptLanguage: request.headers.get('accept-language'),
  })
  return {
    units: data?.units === 'imperial' ? 'imperial' : 'metric',
    locale,
    tz: resolveAthleteTimeZone({ cookieTz: tzFromCookieHeader(cookie), settingsTz: data?.timezone }),
  }
}

export interface CompareCandidate {
  id: string
  date: string
  time: string
  name: string | null
  distanceM: number | null
  durationS: number | null
  avgPaceSPerKm: number | null
  hasLaps: boolean
  /** Distance within the "match" margin of the reference run: a fair run to compare it with. */
  similar: boolean
}

/** The athlete's recent runs, newest first, except the reference, each flagged when its distance is close to the reference's. */
export async function listCandidates(
  supabase: SupabaseClient<Database>,
  userId: string,
  referenceId: string,
  tz: string,
  limit = 50,
  include: string[] = []
): Promise<{ ok: true; reference: CompareCandidate; candidates: CompareCandidate[] } | { ok: false; status: 404; error: string }> {
  const ref = await resolveRun(supabase, userId, { activityId: referenceId }, tz)
  if (!ref.ok) return { ok: false, status: 404, error: 'Run not found.' }
  const margin = ref.run.distanceM ? distanceMarginsM(ref.run.distanceM).match : null
  const toCandidate = (r: typeof ref.run): CompareCandidate => ({
    id: r.id,
    date: r.localDate,
    time: r.localTime,
    name: r.name,
    distanceM: r.distanceM,
    durationS: r.durationS,
    avgPaceSPerKm: r.distanceM && r.distanceM > 0 && r.durationS && r.durationS > 0 ? (r.durationS / r.distanceM) * 1000 : null,
    hasLaps: r.laps.length > 1,
    similar: margin != null && ref.run.distanceM != null && r.distanceM != null && Math.abs(r.distanceM - ref.run.distanceM) <= margin,
  })
  const recent = await listRecentRuns(supabase, userId, tz, limit + 1)
  const candidates = recent.filter((r) => r.id !== ref.run.id).slice(0, limit).map(toCandidate)
  // Runs already chosen (editing a comparison) are listed even when older than the window, so they can be unticked.
  const known = new Set([ref.run.id, ...candidates.map((c) => c.id)])
  const extra = [...new Set(include)].filter((id) => !known.has(id) && UUID.test(id)).slice(0, MAX_COMPARE_RUNS)
  const found = await Promise.all(extra.map((id) => resolveRun(supabase, userId, { activityId: id }, tz)))
  for (const f of found) if (f.ok) candidates.push(toCandidate(f.run))
  return { ok: true, reference: toCandidate(ref.run), candidates }
}
