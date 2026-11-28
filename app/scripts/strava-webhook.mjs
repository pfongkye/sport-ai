// Manage the Strava push subscription (one per Strava API app).
//   node scripts/strava-webhook.mjs create <callback_url>   (POST, Strava calls our GET handshake)
//   node scripts/strava-webhook.mjs view                    (GET)
//   node scripts/strava-webhook.mjs delete <subscription_id> (DELETE)
// Env: STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_WEBHOOK_VERIFY_TOKEN (read from the
// shell, or from app/.env.local when present). The callback URL must be public HTTPS, e.g.
// https://<cloud-run-host>/api/integrations/strava/webhook, and the deployed app must
// already have the same STRAVA_WEBHOOK_VERIFY_TOKEN, or the handshake returns 403.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const API = 'https://www.strava.com/api/v3/push_subscriptions'

const envFile = resolve(dirname(fileURLToPath(import.meta.url)), '..', '.env.local')
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

const [cmd, arg] = process.argv.slice(2)
const need = (name) => {
  const v = process.env[name]
  if (!v) {
    console.error(`Missing env ${name}`)
    process.exit(1)
  }
  return v
}

async function call(method, url, form) {
  const res = await fetch(url, {
    method,
    headers: form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined,
    body: form ? new URLSearchParams(form) : undefined,
  })
  const text = await res.text()
  console.log(res.status, text || '(empty)')
  if (!res.ok) process.exit(1)
}

const creds = () => ({
  client_id: need('STRAVA_CLIENT_ID'),
  client_secret: need('STRAVA_CLIENT_SECRET'),
})

if (cmd === 'create') {
  if (!arg) {
    console.error('Usage: strava-webhook.mjs create <callback_url>')
    process.exit(1)
  }
  await call('POST', API, {
    ...creds(),
    callback_url: arg,
    verify_token: need('STRAVA_WEBHOOK_VERIFY_TOKEN'),
  })
  console.log('Set STRAVA_WEBHOOK_SUBSCRIPTION_ID to the returned id.')
} else if (cmd === 'view') {
  const q = new URLSearchParams(creds())
  await call('GET', `${API}?${q}`)
} else if (cmd === 'delete') {
  if (!arg || !/^\d+$/.test(arg)) {
    console.error('Usage: strava-webhook.mjs delete <subscription_id>')
    process.exit(1)
  }
  const q = new URLSearchParams(creds())
  await call('DELETE', `${API}/${arg}?${q}`)
} else {
  console.error('Usage: strava-webhook.mjs create <callback_url> | view | delete <subscription_id>')
  process.exit(1)
}
