import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Full account export (account-deletion spec, Req 6). Pure builder: the route supplies the two
 * clients and the session user. Nothing here logs.
 *
 * Which client reads which table, and why:
 *  - `user` (cookie client, RLS): tables where the athlete has SELECT on every listed column.
 *  - `admin` (service role): tables or columns the athlete cannot read (RLS without policy, or
 *    no column grant since 025/029/031/033/035). Every admin query filters on the session user id.
 * Column lists are explicit. A new column is not exported until it is added here.
 */

export const EXPORT_SCHEMA = 'sport-ai.account-export'
export const EXPORT_VERSION = 1

/** Signed download links stay valid for 15 minutes. */
export const SIGNED_URL_TTL_S = 900
/** Rows per request. PostgREST caps a response at PGRST_DB_MAX_ROWS (1000 in docker-compose). */
export const PAGE_SIZE = 1000
/**
 * Budget for the serialised rows of all tables. Cloud Run answers at most 32 MiB for a
 * non-streamed HTTP/1 response, so the JSON stays below it. Rows past the budget are left out and
 * reported in `truncated`.
 */
export const MAX_EXPORT_BYTES = 25 * 1024 * 1024
/** Safety stop per table so a loop can never run away (rows). */
export const MAX_ROWS_PER_TABLE = 200_000
/** Stored files listed and signed per export. */
export const MAX_FILES = 2000

/** Buckets whose objects live under `<user_id>/` (migration 008). `recipe-images` is read per recipe. */
export const USER_BUCKETS = ['activities', 'nutrition', 'audio'] as const
export const RECIPE_IMAGE_BUCKET = 'recipe-images'

/**
 * Columns that must never reach the export, by table. A test checks that no table spec selects one
 * of them and that their values are absent from the response.
 * - user_settings.ai_api_key_enc: the athlete's AI key. Only the boolean `ai_own_key_set` is exported,
 *   read with a `not null` filter so the value is never fetched.
 * - strava_connections.access_token_enc / refresh_token_enc: Strava OAuth tokens. `expires_at` (token
 *   expiry) is left out too.
 * - global_ai_keys.api_key_enc: system key, not athlete data. The table is not exported.
 */
export const SECRET_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  user_settings: ['ai_api_key_enc'],
  strava_connections: ['access_token_enc', 'refresh_token_enc', 'expires_at'],
  global_ai_keys: ['api_key_enc'],
}

type Row = Record<string, unknown>
// The generated Database type does not cover every table (strava_connections, recipes...), so the
// builder works on the untyped client and the column lists below are the contract.
type Client = SupabaseClient

export interface TableSpec {
  name: string
  client: 'user' | 'admin'
  /** Column holding the athlete's id (`id` on profiles, `owner_id` on recipes). */
  filterColumn: string
  columns: readonly string[]
  /** Unique, stable order so pages never overlap or skip. */
  orderBy: readonly string[]
  /** Select the rows whose `filterColumn` is in the ids of the owned recipes. */
  byOwnedRecipes?: boolean
  why: string
}

const user = 'user' as const
const admin = 'admin' as const

/** Small tables first, large ones last, so the size budget cuts the biggest data first. */
export const TABLE_SPECS: readonly TableSpec[] = [
  {
    name: 'profiles',
    client: user,
    filterColumn: 'id',
    columns: [
      'id',
      'display_name',
      'avatar_url',
      'date_of_birth',
      'weight_kg',
      'height_cm',
      'sport_prefs',
      'primary_goal',
      'training_days',
      'home_lat',
      'home_lng',
      'home_label',
      'gender',
      'calc_constant',
      'created_at',
      'updated_at',
    ],
    orderBy: ['id'],
    why: 'owner RLS (002), table-level grants',
  },
  {
    name: 'user_settings',
    client: admin,
    filterColumn: 'user_id',
    columns: [
      'user_id',
      'ai_provider',
      'ai_model',
      'units',
      'language',
      'timezone',
      'updated_at',
      'ai_model_coach',
      'ai_model_analyst',
      'ai_model_nutrition',
      'ai_model_meal',
      'ai_model_habits',
      'ai_model_chosen',
    ],
    orderBy: ['user_id'],
    why: 'per-role models and ai_model_chosen have no grant for authenticated (026, 028, 034)',
  },
  {
    name: 'user_nutrition_preferences',
    client: user,
    filterColumn: 'user_id',
    columns: ['user_id', 'diet', 'allergies', 'dislikes', 'cuisines', 'created_at', 'updated_at'],
    orderBy: ['user_id'],
    why: 'owner RLS (021)',
  },
  {
    name: 'health_consents',
    client: user,
    filterColumn: 'user_id',
    columns: ['id', 'kind', 'version', 'granted_at', 'withdrawn_at'],
    orderBy: ['granted_at', 'id'],
    why: 'owner SELECT (035)',
  },
  {
    name: 'athlete_metrics',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'date',
      'metric',
      'value',
      'source',
      'confirmed_deviation',
      'created_at',
      'updated_at',
    ],
    orderBy: ['date', 'metric'],
    why: 'owner SELECT (035)',
  },
  {
    name: 'region_soreness',
    client: user,
    filterColumn: 'user_id',
    columns: ['local_date', 'region', 'value', 'created_at', 'updated_at'],
    orderBy: ['local_date', 'region'],
    why: 'owner SELECT (037)',
  },
  {
    name: 'strava_connections',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'user_id',
      'athlete_id',
      'athlete_firstname',
      'athlete_lastname',
      'athlete_username',
      'scope',
      'last_synced_at',
      'created_at',
      'updated_at',
    ],
    orderBy: ['user_id'],
    why: 'owner RLS (011); token columns are not listed',
  },
  {
    name: 'ai_user_limits',
    client: admin,
    filterColumn: 'user_id',
    columns: ['user_id', 'daily_cap', 'updated_at'],
    orderBy: ['user_id'],
    why: 'server only (033); updated_by (an admin email) is left out',
  },
  {
    name: 'ai_usage',
    client: admin,
    filterColumn: 'user_id',
    columns: ['day', 'calls'],
    orderBy: ['day'],
    why: 'server only (033)',
  },
  {
    name: 'daily_checkins',
    client: user,
    filterColumn: 'user_id',
    columns: ['date', 'mood', 'energy', 'soreness', 'sleep_h', 'notes', 'created_at', 'updated_at'],
    orderBy: ['date'],
    why: 'owner RLS (027)',
  },
  {
    name: 'training_plans',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'id',
      'title',
      'goal',
      'start_date',
      'end_date',
      'status',
      'recap',
      'constraints',
      'created_at',
    ],
    orderBy: ['id'],
    why: 'owner RLS (004, 016, 017)',
  },
  {
    name: 'planned_sessions',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'id',
      'plan_id',
      'scheduled_date',
      'sport_type',
      'session_type',
      'description',
      'target_distance_m',
      'target_duration_s',
      'target_hr_zone',
      'status',
      'completed_activity_id',
      'ai_notes',
      'created_at',
    ],
    orderBy: ['id'],
    why: 'owner RLS (004)',
  },
  {
    name: 'coach_sessions',
    client: user,
    filterColumn: 'user_id',
    columns: ['id', 'title', 'recall_other_chats', 'created_at', 'updated_at'],
    orderBy: ['id'],
    why: 'owner RLS (018, 019)',
  },
  {
    name: 'coach_memories',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'id',
      'title',
      'summary',
      'message_count',
      'source_started_at',
      'source_ended_at',
      'created_at',
      'updated_at',
    ],
    orderBy: ['id'],
    why: 'owner RLS (018)',
  },
  {
    name: 'recipes',
    client: user,
    filterColumn: 'owner_id',
    columns: [
      'id',
      'title',
      'description',
      'ingredients',
      'steps',
      'macros',
      'day_types',
      'meal_slot',
      'diet_tags',
      'allergens',
      'tags',
      'emoji',
      'image_path',
      'source',
      'visibility',
      'parent_recipe_id',
      'base_locale',
      'created_at',
    ],
    orderBy: ['id'],
    why: 'owner RLS (021); filtered on owner_id because RLS also shows shared and global recipes of others',
  },
  {
    name: 'recipe_translations',
    client: user,
    filterColumn: 'recipe_id',
    byOwnedRecipes: true,
    columns: [
      'recipe_id',
      'locale',
      'title',
      'description',
      'ingredients',
      'steps',
      'source',
      'created_at',
    ],
    orderBy: ['recipe_id', 'locale'],
    why: 'no user_id column; translations of the recipes the athlete owns (023)',
  },
  {
    name: 'recipe_likes',
    client: user,
    filterColumn: 'user_id',
    columns: ['recipe_id', 'created_at'],
    orderBy: ['recipe_id'],
    why: 'owner RLS (021)',
  },
  {
    name: 'recipe_suggestions',
    client: user,
    filterColumn: 'user_id',
    columns: ['id', 'recipe_id', 'suggested_date', 'meal_slot', 'day_type', 'action', 'created_at'],
    orderBy: ['id'],
    why: 'owner RLS (021)',
  },
  {
    name: 'recipe_image_generations',
    client: user,
    filterColumn: 'user_id',
    columns: ['id', 'recipe_id', 'status', 'created_at'],
    orderBy: ['id'],
    why: 'owner SELECT (022)',
  },
  {
    name: 'recipe_translation_jobs',
    client: admin,
    filterColumn: 'user_id',
    columns: ['id', 'recipe_id', 'locale', 'status', 'created_at'],
    orderBy: ['id'],
    why: 'RLS on with no policy (023): server only',
  },
  {
    name: 'nutrition_analyses',
    client: user,
    filterColumn: 'user_id',
    columns: ['id', 'created_at'],
    orderBy: ['id'],
    why: 'owner RLS (024)',
  },
  {
    name: 'nutrition_logs',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'id',
      'logged_at',
      'meal_type',
      'photo_url',
      'ai_identified',
      'user_corrected',
      'macros',
      'notes',
      'items',
      'source',
      'status',
      'local_date',
      'created_at',
    ],
    orderBy: ['id'],
    why: 'owner RLS (006, 024)',
  },
  {
    name: 'weekly_agent_runs',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'id',
      'week_start',
      'status',
      'attempts',
      'next_attempt_at',
      'preview',
      'seen_at',
      'started_at',
      'finished_at',
      'created_at',
      'updated_at',
    ],
    orderBy: ['id'],
    why: 'owner SELECT on these columns (029); last_error (provider error text) has no grant and is left out',
  },
  {
    name: 'suggested_routes',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'id',
      'planned_session_id',
      'requested_distance_m',
      'distance_m',
      'ascent_m',
      'descent_m',
      'terrain',
      'start_lat',
      'start_lng',
      'start_label',
      'geometry',
      'elevation_profile',
      'bbox',
      'created_at',
      'updated_at',
    ],
    orderBy: ['id'],
    why: 'owner RLS (014)',
  },
  {
    name: 'activity_notes',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'id',
      'activity_id',
      'transcript',
      'source',
      'duration_s',
      'audio_url',
      'message_id',
      'created_at',
    ],
    orderBy: ['id'],
    why: 'owner RLS (010); the embedding vector is derived data and is left out',
  },
  {
    name: 'coaching_messages',
    client: user,
    filterColumn: 'user_id',
    columns: ['id', 'session_id', 'role', 'content', 'audio_url', 'metadata', 'created_at'],
    orderBy: ['id'],
    why: 'owner RLS (005, 018); the embedding vector is derived data and is left out',
  },
  {
    name: 'activities',
    client: user,
    filterColumn: 'user_id',
    columns: [
      'id',
      'source',
      'external_id',
      'sport_type',
      'title',
      'started_at',
      'duration_s',
      'distance_m',
      'elevation_gain_m',
      'avg_hr_bpm',
      'max_hr_bpm',
      'avg_pace_s_per_km',
      'avg_cadence_rpm',
      'calories_kcal',
      'training_load',
      'rpe',
      'notes',
      'file_url',
      'raw_data',
      'created_at',
    ],
    orderBy: ['id'],
    why: 'owner RLS (003, 030)',
  },
  {
    name: 'activity_streams',
    client: user,
    filterColumn: 'user_id',
    columns: ['id', 'activity_id', 'stream_type', 'data', 'created_at'],
    orderBy: ['id'],
    why: 'owner RLS (003); the largest table, read last in pages of 1000',
  },
]

export interface TruncatedInfo {
  reason: 'size_limit' | 'row_limit' | 'file_limit'
  returned: number
}

export interface ExportFile {
  bucket: string
  path: string
  size: number | null
  signed_url: string
  expires_at: string
}

export interface AccountExport {
  schema: typeof EXPORT_SCHEMA
  version: typeof EXPORT_VERSION
  exported_at: string
  user: { id: string; email: string | null }
  tables: Record<string, Row[]>
  files: ExportFile[]
  truncated: Record<string, TruncatedInfo>
}

export type AccountExportResult =
  { ok: true; data: AccountExport } | { ok: false; stage: string; code: string | null }

export interface ExportLimits {
  maxBytes?: number
  maxRowsPerTable?: number
  maxFiles?: number
}

class StageError extends Error {
  constructor(
    readonly stage: string,
    readonly code: string | null
  ) {
    super(stage)
  }
}

const errCode = (e: unknown): string | null => {
  const c = (e as { code?: unknown } | null)?.code
  return typeof c === 'string' ? c : null
}

interface Budget {
  bytes: number
  max: number
}

async function fetchTable(
  client: Client,
  spec: TableSpec,
  value: string | string[],
  budget: Budget,
  maxRows: number,
  out: Row[]
): Promise<TruncatedInfo | null> {
  const chunks: (string | string[])[] = Array.isArray(value)
    ? Array.from({ length: Math.ceil(value.length / 100) }, (_, i) =>
        value.slice(i * 100, i * 100 + 100)
      )
    : [value]
  const cols = spec.columns.join(', ')
  for (const chunk of chunks) {
    for (let from = 0; ; from += PAGE_SIZE) {
      if (out.length >= maxRows) return { reason: 'row_limit', returned: out.length }
      let q = client.from(spec.name).select(cols)
      q = Array.isArray(chunk) ? q.in(spec.filterColumn, chunk) : q.eq(spec.filterColumn, chunk)
      for (const o of spec.orderBy) q = q.order(o, { ascending: true })
      const { data, error } = await q.range(from, from + PAGE_SIZE - 1)
      if (error) throw new StageError(spec.name, errCode(error))
      const page = (data ?? []) as unknown as Row[]
      // A page can be shorter than PAGE_SIZE when the server caps rows lower: only an empty page ends.
      if (page.length === 0) break
      for (const row of page) {
        const size = JSON.stringify(row).length + 1
        if (budget.bytes + size > budget.max) return { reason: 'size_limit', returned: out.length }
        if (out.length >= maxRows) return { reason: 'row_limit', returned: out.length }
        budget.bytes += size
        out.push(row)
      }
    }
  }
  return null
}

interface StorageEntry {
  name: string
  id: string | null
  metadata?: { size?: number } | null
}

/** Every object under `prefix`, with pagination (Storage `list` returns 100 entries by default). */
async function listObjects(
  admin: Client,
  bucket: string,
  prefix: string,
  limit: number,
  depth = 0
): Promise<{ path: string; size: number | null }[]> {
  const found: { path: string; size: number | null }[] = []
  for (let offset = 0; found.length < limit; offset += 100) {
    const { data, error } = await admin.storage
      .from(bucket)
      .list(prefix, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw new StageError(`storage:${bucket}`, errCode(error))
    const entries = (data ?? []) as StorageEntry[]
    if (entries.length === 0) break
    for (const e of entries) {
      const path = `${prefix}/${e.name}`
      if (e.id === null) {
        if (depth < 5)
          found.push(...(await listObjects(admin, bucket, path, limit - found.length, depth + 1)))
      } else {
        found.push({ path, size: typeof e.metadata?.size === 'number' ? e.metadata.size : null })
      }
      if (found.length >= limit) break
    }
  }
  return found
}

async function buildFiles(
  admin: Client,
  userId: string,
  tables: Record<string, Row[]>,
  now: Date,
  maxFiles: number,
  truncated: Record<string, TruncatedInfo>
): Promise<ExportFile[]> {
  const wanted = new Map<string, { bucket: string; path: string; size: number | null }>()
  const add = (bucket: string, path: string, size: number | null) => {
    const key = `${bucket}\n${path}`
    const prev = wanted.get(key)
    if (!prev) wanted.set(key, { bucket, path, size })
    else if (prev.size === null) prev.size = size
  }

  for (const bucket of USER_BUCKETS) {
    for (const o of await listObjects(admin, bucket, userId, maxFiles + 1))
      add(bucket, o.path, o.size)
  }
  // Raw files named by activities.file_url that the listing did not return (own prefix only).
  for (const a of tables.activities ?? []) {
    const p = a.file_url
    if (typeof p === 'string' && p.startsWith(`${userId}/`)) add('activities', p, null)
  }
  for (const r of tables.recipes ?? []) {
    if (typeof r.image_path === 'string' && r.image_path)
      add(RECIPE_IMAGE_BUCKET, r.image_path, null)
  }

  let list = [...wanted.values()]
  if (list.length > maxFiles) {
    list = list.slice(0, maxFiles)
    truncated.files = { reason: 'file_limit', returned: list.length }
  }

  const expires = new Date(now.getTime() + SIGNED_URL_TTL_S * 1000).toISOString()
  const files: ExportFile[] = []
  for (const bucket of [...USER_BUCKETS, RECIPE_IMAGE_BUCKET]) {
    const inBucket = list.filter((f) => f.bucket === bucket)
    for (let i = 0; i < inBucket.length; i += 100) {
      const batch = inBucket.slice(i, i + 100)
      const { data, error } = await admin.storage.from(bucket).createSignedUrls(
        batch.map((f) => f.path),
        SIGNED_URL_TTL_S
      )
      if (error) throw new StageError(`sign:${bucket}`, errCode(error))
      const urls = new Map((data ?? []).map((d) => [d.path, d.signedUrl]))
      for (const f of batch) {
        const url = urls.get(f.path)
        if (url)
          files.push({ bucket, path: f.path, size: f.size, signed_url: url, expires_at: expires })
      }
    }
  }
  return files
}

/**
 * Builds the export for `me`. `me.id` must come from `supabase.auth.getUser()`, never from the
 * request. Never throws: a failure answers `{ ok: false, stage, code }` with the table or step name
 * and the Postgres/Storage error code only.
 */
export async function buildAccountExport(
  deps: { supabase: Client; admin: Client },
  me: { id: string; email: string | null },
  now: Date = new Date(),
  limits: ExportLimits = {}
): Promise<AccountExportResult> {
  const budget: Budget = { bytes: 0, max: limits.maxBytes ?? MAX_EXPORT_BYTES }
  const maxRows = limits.maxRowsPerTable ?? MAX_ROWS_PER_TABLE
  const tables: Record<string, Row[]> = {}
  const truncated: Record<string, TruncatedInfo> = {}
  try {
    for (const spec of TABLE_SPECS) {
      const rows: Row[] = []
      tables[spec.name] = rows
      const value = spec.byOwnedRecipes ? (tables.recipes ?? []).map((r) => String(r.id)) : me.id
      if (Array.isArray(value) && value.length === 0) continue
      const client = spec.client === 'admin' ? deps.admin : deps.supabase
      const cut = await fetchTable(client, spec, value, budget, maxRows, rows)
      if (cut) truncated[spec.name] = cut
    }

    // The key itself is never fetched: filter on "not null" and read the id column only.
    const settings = tables.user_settings ?? []
    if (settings.length > 0) {
      const { data, error } = await deps.admin
        .from('user_settings')
        .select('user_id')
        .eq('user_id', me.id)
        .not('ai_api_key_enc', 'is', null)
      if (error) throw new StageError('user_settings', errCode(error))
      const hasKey = ((data ?? []) as unknown[]).length > 0
      for (const row of settings) row.ai_own_key_set = hasKey
    }

    const files = await buildFiles(
      deps.admin,
      me.id,
      tables,
      now,
      limits.maxFiles ?? MAX_FILES,
      truncated
    )
    return {
      ok: true,
      data: {
        schema: EXPORT_SCHEMA,
        version: EXPORT_VERSION,
        exported_at: now.toISOString(),
        user: { id: me.id, email: me.email },
        tables,
        files,
        truncated,
      },
    }
  } catch (e) {
    if (e instanceof StageError) return { ok: false, stage: e.stage, code: e.code }
    return { ok: false, stage: 'unexpected', code: errCode(e) }
  }
}
