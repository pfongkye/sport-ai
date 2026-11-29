import { describe, it, expect, vi, beforeEach } from 'vitest'

let locale: 'en' | 'fr' | 'throw' = 'en'
let localeCalls = 0
vi.mock('./server', () => ({
  getLocale: async () => {
    localeCalls++
    if (locale === 'throw') throw new Error('outside request scope')
    return locale
  },
}))
let authUser: { id: string } | null = { id: 'u1' }
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: authUser } }) } }),
}))

import { apiError, apiT } from './api-error'
import { POST as parse } from '@/app/api/activities/parse/route'
import { POST as upload } from '@/app/api/activities/upload/route'
import { PATCH as homeLocation } from '@/app/api/profile/home-location/route'

beforeEach(() => {
  locale = 'en'
  localeCalls = 0
  authUser = { id: 'u1' }
})

describe('apiError', () => {
  it('returns the English message and keeps the status', async () => {
    const res = await apiError('api.noFiles', 400)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'No files provided' })
  })

  it('returns French when the request locale is fr', async () => {
    locale = 'fr'
    const res = await apiError('api.noFiles', 400)
    expect(await res.json()).toEqual({ error: 'Aucun fichier fourni' })
  })

  it('falls back to English outside a request scope', async () => {
    locale = 'throw'
    expect(await apiT('api.noFiles')).toBe('No files provided')
  })
})

describe('translated route errors', () => {
  const post = (url: string, body: unknown) =>
    new Request(url, { method: 'POST', body: JSON.stringify(body) })

  it('activities/parse: empty text in fr, same status', async () => {
    locale = 'fr'
    const res = await parse(post('http://x/api/activities/parse', { text: '   ' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Aucun texte fourni' })
  })

  it('activities/parse: empty text in en', async () => {
    const res = await parse(post('http://x/api/activities/parse', { text: '' }))
    expect(await res.json()).toEqual({ error: 'No text provided' })
  })

  it('home-location: out-of-range latitude in fr', async () => {
    locale = 'fr'
    const res = await homeLocation(
      new Request('http://x/api/profile/home-location', {
        method: 'PATCH',
        body: JSON.stringify({ home_lat: 120, home_lng: 2 }),
      })
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('La latitude doit être comprise entre -90 et 90')
  })

  it('upload: per-file errors in fr, locale resolved once for several bad files', async () => {
    locale = 'fr'
    const form = new FormData()
    form.append('files', new File(['x'], 'a.txt'))
    form.append('files', new File(['x'], 'b.doc'))
    form.append('files', new File(['x'], 'c.pdf'))
    const res = await upload(new Request('http://x/api/activities/upload', { method: 'POST', body: form }))
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.results.map((r: { message: string }) => r.message)).toEqual(
      Array(3).fill('Format non pris en charge (utilisez .fit, .gpx, .tcx)')
    )
    expect(localeCalls).toBe(1)
  })
})
