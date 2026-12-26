'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ActivityUploader } from './activity-uploader'
import { AddActivityByVoice } from './add-activity-by-voice'
import { StravaImportPanel } from '@/components/strava/strava-import-panel'
import { http } from '@/lib/http'
import { ACTIVITIES_PAGE_SIZE } from '@/lib/activities/cursor'
import { friendlyApiError, friendlyNetworkError } from '@/lib/i18n/friendly-error'
import { useLocale, useT } from '@/lib/i18n/client'
import { sportLabel } from '@/lib/i18n/labels'
import {
  SPORT_EMOJI,
  formatDistance,
  formatDuration,
  formatPace,
  timeAgo,
} from '@/lib/utils'

interface ActivityRow {
  id: string
  sport_type: string
  source: string
  started_at: string
  duration_s: number | null
  distance_m: number | null
  elevation_gain_m: number | null
  avg_hr_bpm: number | null
  avg_pace_s_per_km: number | null
  avg_cadence_rpm: number | null
  training_load: number | null
  title: string | null
  notes: string | null
}

const SPORTS = ['all', 'run', 'football', 'gym', 'cycle', 'other']

export function ActivitiesView({
  initialActivities,
  initialNextCursor,
}: {
  initialActivities: ActivityRow[]
  initialNextCursor: string | null
}) {
  const t = useT()
  const locale = useLocale()
  const [showUpload, setShowUpload] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [showStrava, setShowStrava] = useState(false)
  const [filter, setFilter] = useState('all')
  const [activities, setActivities] = useState(initialActivities)
  const [nextCursor, setNextCursor] = useState(initialNextCursor)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadedMore, setLoadedMore] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [prevInitial, setPrevInitial] = useState(initialActivities)
  // Only the latest request may update the list; older ones are aborted and their results ignored.
  const requestId = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  // Id of the first row added by "Load more": it receives focus once rendered.
  const focusId = useRef<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // The server-rendered first page changed (router.refresh after an upload): show it for "all".
  if (prevInitial !== initialActivities) {
    setPrevInitial(initialActivities)
    if (filter === 'all') {
      setActivities(initialActivities)
      setNextCursor(initialNextCursor)
    }
  }

  useEffect(() => () => abortRef.current?.abort(), [])

  useEffect(() => {
    if (!focusId.current) return
    const id = focusId.current
    focusId.current = null
    listRef.current?.querySelector<HTMLElement>(`a[data-activity-id="${id}"]`)?.focus()
  }, [activities])

  async function fetchPage(sport: string, cursor: string | null, append: boolean) {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const id = ++requestId.current
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ limit: String(ACTIVITIES_PAGE_SIZE) })
      if (sport !== 'all') params.set('sport', sport)
      if (cursor) params.set('cursor', cursor)
      const res = await http(`/api/activities?${params}`, { signal: controller.signal })
      const json = (await res.json().catch(() => null)) as {
        activities?: ActivityRow[]
        nextCursor?: string | null
        error?: unknown
      } | null
      if (id !== requestId.current) return
      if (!res.ok || !json || !Array.isArray(json.activities)) {
        setError(friendlyApiError(locale, res.status, json?.error, 'act.loadFailed'))
        return
      }
      const incoming = json.activities
      if (append) {
        const seen = new Set(activities.map((a) => a.id))
        const fresh = incoming.filter((a) => !seen.has(a.id))
        if (fresh.length) focusId.current = fresh[0].id
        setActivities([...activities, ...fresh])
        setLoadedMore(true)
        const loaded = fresh.length === 1 ? t('act.loadedMore.one') : t('act.loadedMore', { n: fresh.length })
        setAnnouncement(json.nextCursor ? loaded : `${loaded}. ${t('act.noMore')}`)
      } else {
        setActivities(Array.from(new Map(incoming.map((a) => [a.id, a])).values()))
      }
      setNextCursor(json.nextCursor ?? null)
    } catch (err) {
      if (id !== requestId.current || (err instanceof DOMException && err.name === 'AbortError')) return
      setError(friendlyNetworkError(locale))
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }

  function changeFilter(next: string) {
    if (next === filter) return
    setFilter(next)
    setLoadedMore(false)
    setAnnouncement('')
    setNextCursor(null)
    if (next === 'all') {
      // The server-rendered first page is already the "all" list.
      abortRef.current?.abort()
      requestId.current++
      setLoading(false)
      setError(null)
      setActivities(initialActivities)
      setNextCursor(initialNextCursor)
      return
    }
    setActivities([])
    void fetchPage(next, null, false)
  }

  const retry = () => (activities.length || filter === 'all' ? fetchPage(filter, nextCursor, true) : fetchPage(filter, null, false))

  return (
    <div className="p-4 md:p-6 space-y-5 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h1 className="text-2xl font-bold text-[var(--foreground)]">{t('act.title')}</h1>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setShowAdd((s) => !s)
              setShowUpload(false)
              setShowStrava(false)
            }}
          >
            {showAdd ? t('common.close') : t('act.addByVoice')}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setShowStrava((s) => !s)
              setShowUpload(false)
              setShowAdd(false)
            }}
          >
            {showStrava ? t('common.close') : t('act.importStrava')}
          </Button>
          <Button
            onClick={() => {
              setShowUpload((s) => !s)
              setShowAdd(false)
              setShowStrava(false)
            }}
          >
            {showUpload ? t('common.close') : t('act.upload')}
          </Button>
        </div>
      </div>

      {showAdd && (
        <Card>
          <CardContent className="pt-6">
            <AddActivityByVoice onDone={() => setShowAdd(false)} />
          </CardContent>
        </Card>
      )}

      {showStrava && (
        <Card>
          <CardContent className="pt-6">
            <StravaImportPanel />
          </CardContent>
        </Card>
      )}

      {showUpload && (
        <Card>
          <CardContent className="pt-6">
            <ActivityUploader onDone={() => setShowUpload(false)} />
          </CardContent>
        </Card>
      )}

      {/* Sport filter */}
      <div className="flex gap-1.5 flex-wrap">
        {SPORTS.map((s) => (
          <button
            key={s}
            onClick={() => changeFilter(s)}
            aria-pressed={filter === s}
            className={
              'rounded-full border px-3 py-1 text-xs font-medium transition-colors ' +
              (filter === s
                ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]'
                : 'border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]')
            }
          >
            {s === 'all' ? t('act.all') : (SPORT_EMOJI[s] ?? '') + ' ' + sportLabel(t, s)}
          </button>
        ))}
      </div>

      {/* Feed */}
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      {!activities.length ? (
        loading ? (
          <p className="text-sm text-[var(--muted-foreground)] py-6 text-center" aria-busy="true">
            {t('act.loadingMore')}
          </p>
        ) : error ? null : (
          <Card className="border-dashed">
            <CardContent className="py-10 text-center">
              <p className="text-sm text-[var(--muted-foreground)]">
                {filter === 'all' ? t('act.emptyAll') : t('act.emptySport', { sport: sportLabel(t, filter) })}
              </p>
            </CardContent>
          </Card>
        )
      ) : (
        <div
          ref={listRef}
          className="flex flex-col gap-3"
          aria-label={t('act.listLabel')}
          aria-busy={loading}
        >
          {activities.map((a) => (
            <Link key={a.id} href={`/activities/${a.id}`} data-activity-id={a.id} className="block">
              <Card className="hover:bg-[var(--muted)]/40 transition-colors cursor-pointer">
                <CardContent className="py-3 px-4 flex items-center gap-3">
                  <span className="text-2xl shrink-0" aria-hidden>
                    {SPORT_EMOJI[a.sport_type] ?? '🏅'}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium truncate">
                        {a.title || sportLabel(t, a.sport_type)}
                      </span>
                      <span className="text-xs text-[var(--muted-foreground)]">
                        {timeAgo(a.started_at, undefined, locale)}
                      </span>
                    </div>
                    {a.notes ? (
                      <p className="mt-0.5 truncate text-xs text-[var(--muted-foreground)]" data-testid="activity-row-notes">
                        {a.notes}
                      </p>
                    ) : null}
                    <div className="flex items-center gap-3 mt-0.5 text-xs text-[var(--muted-foreground)] flex-wrap">
                      {a.distance_m ? <span>{formatDistance(a.distance_m, 'metric', locale)}</span> : null}
                      {a.duration_s ? <span>{formatDuration(a.duration_s)}</span> : null}
                      {a.avg_pace_s_per_km ? <span>{formatPace(a.avg_pace_s_per_km)}</span> : null}
                      {a.avg_hr_bpm ? <span>{a.avg_hr_bpm} bpm</span> : null}
                    </div>
                  </div>
                  {a.training_load ? (
                    <Badge variant="secondary" className="shrink-0 text-xs">
                      {t('act.load', { n: Math.round(a.training_load) })}
                    </Badge>
                  ) : null}
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-[var(--destructive)]">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={retry} disabled={loading}>
            {t('act.retry')}
          </Button>
        </div>
      )}

      {nextCursor && activities.length > 0 && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => fetchPage(filter, nextCursor, true)}
            disabled={loading}
            aria-busy={loading}
          >
            {loading ? t('act.loadingMore') : t('act.loadMore')}
          </Button>
        </div>
      )}

      {!nextCursor && loadedMore && activities.length > 0 && (
        <p className="text-center text-sm text-[var(--muted-foreground)]">{t('act.noMore')}</p>
      )}
    </div>
  )
}
