/**
 * Garmin Connect Developer Program (Activity API), OAuth 2.0 with PKCE.
 *
 * Credentials: GARMIN_CLIENT_ID / GARMIN_CLIENT_SECRET, issued to an approved Garmin partner
 * application (https://developer.garmin.com/gc-developer-program/). See docs/connectors.md.
 *
 * Garmin serves activities in windows of at most 24 hours (by upload time). `listActivities` walks
 * back day by day, joins the activity summaries with the FIT file links of the same window and
 * stops once it has enough. The endpoints follow Garmin's published API; they were NOT run against a
 * real Garmin account (no partner keys in this repo), see docs/connectors.md "Verification status".
 */

import {
  env,
  providerHttpError,
  type ConnectorProvider,
  type ConnectorSession,
  type ConnectorTokens,
  type RemoteActivity,
} from './types'

const AUTHORIZE_URL = 'https://connect.garmin.com/oauth2Confirm'
const TOKEN_URL = 'https://diauth.garmin.com/di-oauth2-service/oauth/token'
const API_BASE = 'https://apis.garmin.com/wellness-api/rest'

/** Garmin refuses a pull window longer than 24 hours. */
const WINDOW_S = 24 * 3600
/** How far back one listing looks, in days. Each day is two requests. */
export const GARMIN_LOOKBACK_DAYS = 14
/** Days fetched at the same time. Small, to stay under Garmin's rate limit. */
const PARALLEL_DAYS = 4

interface GarminTokenResponse {
  access_token: string
  refresh_token?: string
  expires_in?: number
  scope?: string
}

interface GarminSummary {
  summaryId: string
  activityId?: number
  activityName?: string
  activityType?: string
  startTimeInSeconds: number
  durationInSeconds?: number
  distanceInMeters?: number
}

interface GarminFileRef {
  summaryId: string
  fileType?: string
  callbackURL?: string
}

function creds(): { clientId: string; clientSecret: string } {
  const clientId = env('GARMIN_CLIENT_ID')
  const clientSecret = env('GARMIN_CLIENT_SECRET')
  if (!clientId || !clientSecret) {
    throw new Error('Garmin is not configured. Set GARMIN_CLIENT_ID and GARMIN_CLIENT_SECRET.')
  }
  return { clientId, clientSecret }
}

function toTokens(t: GarminTokenResponse, externalUserId: string | null): ConnectorTokens {
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token ?? null,
    expiresAt: t.expires_in ? Math.floor(Date.now() / 1000) + t.expires_in : null,
    scope: t.scope ?? null,
    externalUserId,
    displayName: null,
  }
}

async function tokenRequest(params: Record<string, string>): Promise<GarminTokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  })
  if (!res.ok) {
    const body = await res.text()
    // A refused refresh token (revoked, expired) comes back as 400 / 401: the athlete must reconnect.
    if (res.status === 400 || res.status === 401) throw providerHttpError('Garmin', 'token request', 401, body)
    throw providerHttpError('Garmin', 'token request', res.status, body)
  }
  return (await res.json()) as GarminTokenResponse
}

async function api<T>(session: ConnectorSession, path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${session.accessToken}` } })
  if (!res.ok) throw providerHttpError('Garmin', path.split('?')[0], res.status, await res.text())
  return (await res.json()) as T
}

/** Summaries and file links of one 24 h upload window, joined on summaryId. Files without a summary are dropped. */
async function fetchWindow(session: ConnectorSession, startS: number): Promise<RemoteActivity[]> {
  const q = `uploadStartTimeInSeconds=${startS}&uploadEndTimeInSeconds=${startS + WINDOW_S - 1}`
  const [summaries, files] = await Promise.all([
    api<GarminSummary[]>(session, `/activities?${q}`),
    api<GarminFileRef[]>(session, `/activityFiles?${q}`),
  ])
  const fileBySummary = new Map<string, string>()
  for (const f of files ?? []) {
    if (f.callbackURL && (!f.fileType || f.fileType.toUpperCase() === 'FIT')) fileBySummary.set(f.summaryId, f.callbackURL)
  }
  return (summaries ?? []).map((s) => ({
    id: String(s.summaryId),
    name: s.activityName?.trim() || s.activityType || 'Garmin activity',
    sportType: (s.activityType ?? 'other').toLowerCase(),
    startedAt: new Date(s.startTimeInSeconds * 1000).toISOString(),
    distanceM: s.distanceInMeters ?? 0,
    durationS: s.durationInSeconds ?? 0,
    fileUrl: fileBySummary.get(String(s.summaryId)),
  }))
}

export const garmin: ConnectorProvider = {
  id: 'garmin',
  name: 'Garmin',
  envVars: ['GARMIN_CLIENT_ID', 'GARMIN_CLIENT_SECRET'],
  usesPkce: true,

  isConfigured: () => !!env('GARMIN_CLIENT_ID') && !!env('GARMIN_CLIENT_SECRET'),

  buildAuthorizeUrl({ redirectUri, state, codeChallenge }) {
    const { clientId } = creds()
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
    })
    if (codeChallenge) {
      params.set('code_challenge', codeChallenge)
      params.set('code_challenge_method', 'S256')
    }
    return `${AUTHORIZE_URL}?${params.toString()}`
  },

  async exchangeCode({ code, redirectUri, codeVerifier }) {
    const { clientId, clientSecret } = creds()
    const token = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
    })
    // Garmin's own athlete id: needed to recognise the account, not for the data calls.
    let userId: string | null = null
    try {
      const u = await api<{ userId?: string }>({ accessToken: token.access_token, externalUserId: null }, '/user/id')
      userId = u.userId ?? null
    } catch (err) {
      console.error('[connectors/garmin] user id lookup failed', err)
    }
    return toTokens(token, userId)
  },

  async refresh(refreshToken, current) {
    const { clientId, clientSecret } = creds()
    const token = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    })
    // Garmin may rotate the refresh token; keep the old one when it does not send a new one.
    return { ...toTokens(token, current.externalUserId), refreshToken: token.refresh_token ?? refreshToken }
  },

  async listActivities(session, { limit }) {
    const dayStart = Math.floor(Date.now() / 1000 / WINDOW_S) * WINDOW_S
    const out: RemoteActivity[] = []
    for (let i = 0; i < GARMIN_LOOKBACK_DAYS && out.length < limit; i += PARALLEL_DAYS) {
      const starts: number[] = []
      for (let d = i; d < Math.min(i + PARALLEL_DAYS, GARMIN_LOOKBACK_DAYS); d++) starts.push(dayStart - d * WINDOW_S)
      const windows = await Promise.all(starts.map((s) => fetchWindow(session, s)))
      for (const w of windows) out.push(...w)
    }
    const seen = new Set<string>()
    return out
      .filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true)))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit)
  },

  async downloadFile(session, activity) {
    if (!activity.fileUrl) throw new Error('Garmin has no FIT file for this activity')
    const res = await fetch(activity.fileUrl, { headers: { Authorization: `Bearer ${session.accessToken}` } })
    if (!res.ok) throw providerHttpError('Garmin', 'file download', res.status, await res.text())
    return Buffer.from(await res.arrayBuffer())
  },

  async revoke(session) {
    await fetch(`${API_BASE}/user/registration`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${session.accessToken}` },
    })
  },
}
