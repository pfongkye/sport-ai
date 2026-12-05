/**
 * Tiny structured logger for Cloud Run. One JSON object per line on stdout
 * (INFO/WARNING) or stderr (ERROR); Cloud Logging parses it into `jsonPayload`
 * and reads `severity` and `message`.
 *
 * SECURITY: callers must not pass secrets, raw coordinates or place text.
 * `redactSecrets` and `truncate` are applied to upstream text before logging.
 */

export type LogSeverity = 'INFO' | 'WARNING' | 'ERROR'

/** Max chars of an upstream (ORS) body kept in a log line. */
export const UPSTREAM_BODY_MAX = 300

/** Mask API keys / bearer tokens that may appear in URLs, headers or bodies. */
export function redactSecrets(text: string): string {
  return text
    .replace(/([?&](?:api_key|apikey|key|token|access_token)=)[^&\s"'#]+/gi, '$1[redacted]')
    .replace(/(authorization["']?\s*[:=]\s*["']?)(?:bearer\s+)?[^\s"',}]+/gi, '$1[redacted]')
    .replace(/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
}

/** Redact, then cut to `max` chars (adds an ellipsis marker when cut). */
export function truncate(text: string, max: number = UPSTREAM_BODY_MAX): string {
  const clean = redactSecrets(text)
  return clean.length > max ? `${clean.slice(0, max)}…[truncated]` : clean
}

/** Emit one structured log line. `message` is the human-readable summary. */
export function log(
  severity: LogSeverity,
  event: string,
  message: string,
  fields: Record<string, unknown> = {}
): void {
  const line = JSON.stringify({ severity, event, message, ...fields })
  if (severity === 'ERROR') console.error(line)
  else console.warn(line)
}

/** Pull `{message, code, details, hint}`-style fields from a Supabase/Postgres error object. */
function dbFields(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.code !== 'string' && typeof v.message !== 'string') return null
  const out: Record<string, string> = {}
  for (const k of ['code', 'message', 'details', 'hint'] as const) {
    if (typeof v[k] === 'string' && v[k]) out[k] = truncate(v[k] as string)
  }
  return out
}

/**
 * Describe an unknown error as loggable fields: name, message, upstream status
 * and body (from `cause`), Postgres fields, and the stack for unexpected errors.
 * `isSentinel` errors are expected, so their stack is omitted.
 */
export function describeError(err: unknown, isSentinel: boolean): Record<string, unknown> {
  if (!(err instanceof Error)) {
    return { errorName: typeof err, errorMessage: truncate(String(err)) }
  }
  const out: Record<string, unknown> = {
    errorName: err.name,
    errorMessage: truncate(err.message),
  }
  const upstreamStatus = (err as { upstreamStatus?: unknown }).upstreamStatus
  if (typeof upstreamStatus === 'number') out.upstreamStatus = upstreamStatus
  const cause = err.cause
  if (typeof cause === 'string') {
    out.upstreamBody = truncate(cause)
  } else {
    const db = dbFields(cause)
    if (db) out.db = db
    else if (cause instanceof Error) out.cause = truncate(cause.message)
  }
  if (!isSentinel && err.stack) out.stack = redactSecrets(err.stack)
  return out
}
