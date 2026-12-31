/**
 * COROS Open API (https://open.coros.com), OAuth 2.0 authorization code.
 *
 * Credentials: COROS_CLIENT_ID / COROS_CLIENT_SECRET, issued by COROS to an approved application.
 * See docs/connectors.md. COROS lists workouts for a date range of at most 30 days and gives a FIT
 * file URL for each. The endpoints follow COROS's published API; they were NOT run against a real
 * COROS account (no keys in this repo), see docs/connectors.md "Verification status".
 */

import {
  env,
  providerHttpError,
  type ConnectorProvider,
  type ConnectorSession,
  type ConnectorTokens,
  type RemoteActivity,
} from './types'

const BASE = 'https://open.coros.com'
/** COROS answers HTTP 200 with `result` "0000" on success and another code on failure. */
const OK = '0000'
/** Days looked back by one listing (the API allows 30 per request). */
export const COROS_LOOKBACK_DAYS = 30

interface CorosEnvelope<T> {
  result?: string
  message?: string
  data?: T
}

interface CorosTokenData {
  access_token: string
  refresh_token?: string
  expires_in?: number
  openId?: string
}

interface CorosWorkout {
  labelId: string | number
  mode?: number
  startTime: number // epoch seconds
  endTime?: number
  distance?: number // meters
  duration?: number // seconds (timer time)
  totalTime?: number
  name?: string
  fitUrl?: string
}

/** COROS `mode` codes we know. Anything else is "other"; the real sport comes from the FIT file. */
const MODE_SPORT: Record<number, string> = { 8: 'run', 9: 'cycle' }

function creds(): { clientId: string; clientSecret: string } {
  const clientId = env('COROS_CLIENT_ID')
  const clientSecret = env('COROS_CLIENT_SECRET')
  if (!clientId || !clientSecret) {
    throw new Error('COROS is not configured. Set COROS_CLIENT_ID and COROS_CLIENT_SECRET.')
  }
  return { clientId, clientSecret }
}

function yyyymmdd(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, '')
}

async function post<T>(path: string, body: Record<string, string>): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  if (!res.ok) throw providerHttpError('COROS', path, res.status, text)
  let json: CorosEnvelope<T> & Partial<CorosTokenData>
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error(`COROS ${path} returned a body that is not JSON`)
  }
  // The token endpoints return the fields at the top level or under `data`, depending on the version.
  if (json.result && json.result !== OK) throw providerHttpError('COROS', path, 401, `${json.result} ${json.message ?? ''}`)
  return (json.data ?? json) as T
}

function toTokens(t: CorosTokenData, fallbackOpenId: string | null): ConnectorTokens {
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token ?? null,
    expiresAt: t.expires_in ? Math.floor(Date.now() / 1000) + t.expires_in : null,
    externalUserId: t.openId ?? fallbackOpenId,
    displayName: null,
  }
}

export const coros: ConnectorProvider = {
  id: 'coros',
  name: 'COROS',
  envVars: ['COROS_CLIENT_ID', 'COROS_CLIENT_SECRET'],
  usesPkce: false,

  isConfigured: () => !!env('COROS_CLIENT_ID') && !!env('COROS_CLIENT_SECRET'),

  buildAuthorizeUrl({ redirectUri, state }) {
    const { clientId } = creds()
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      state,
    })
    return `${BASE}/oauth2/authorize?${params.toString()}`
  },

  async exchangeCode({ code, redirectUri }) {
    const { clientId, clientSecret } = creds()
    const data = await post<CorosTokenData>('/oauth2/accesstoken', {
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    })
    if (!data.access_token) throw new Error('COROS token response has no access_token')
    return toTokens(data, null)
  },

  async refresh(refreshToken, current) {
    const { clientId, clientSecret } = creds()
    const data = await post<CorosTokenData>('/oauth2/refresh-token', {
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    })
    if (!data.access_token) throw new Error('COROS refresh response has no access_token')
    return { ...toTokens(data, current.externalUserId), refreshToken: data.refresh_token ?? refreshToken }
  },

  async listActivities(session, { limit }) {
    if (!session.externalUserId) throw new Error('COROS openId is missing, reconnect COROS')
    const end = new Date()
    const start = new Date(end.getTime() - (COROS_LOOKBACK_DAYS - 1) * 86_400_000)
    const q = new URLSearchParams({
      token: session.accessToken,
      openId: session.externalUserId,
      startDate: yyyymmdd(start),
      endDate: yyyymmdd(end),
    })
    const res = await fetch(`${BASE}/v2/coros/sport/list?${q.toString()}`)
    const text = await res.text()
    if (!res.ok) throw providerHttpError('COROS', 'workout list', res.status, text)
    const json = JSON.parse(text) as CorosEnvelope<CorosWorkout[]>
    if (json.result && json.result !== OK) throw providerHttpError('COROS', 'workout list', 401, `${json.result} ${json.message ?? ''}`)
    return (json.data ?? [])
      .map<RemoteActivity>((w) => {
        const sportType = MODE_SPORT[w.mode ?? -1] ?? 'other'
        return {
          id: String(w.labelId),
          name: w.name?.trim() || `COROS ${sportType}`,
          sportType,
          startedAt: new Date(w.startTime * 1000).toISOString(),
          distanceM: w.distance ?? 0,
          durationS: w.duration ?? w.totalTime ?? 0,
          fileUrl: w.fitUrl,
        }
      })
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit)
  },

  async downloadFile(_session: ConnectorSession, activity) {
    if (!activity.fileUrl) throw new Error('COROS has no FIT file for this activity')
    // The URL is signed by COROS: no Authorization header.
    const res = await fetch(activity.fileUrl)
    if (!res.ok) throw providerHttpError('COROS', 'file download', res.status, await res.text())
    return Buffer.from(await res.arrayBuffer())
  },
}
