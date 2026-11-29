'use client'

import { useState } from 'react'
import { http } from '@/lib/http'
import { useLocale, useT } from '@/lib/i18n/client'
import { friendlyApiError, friendlyNetworkError } from '@/lib/i18n/friendly-error'
import { fromGeolocation } from '@/lib/integrations/ors/geo'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { ElevationProfile } from './elevation-profile'
import { RouteMapFrame } from './route-map-frame'
import { RouteSummary } from './route-summary'

/** RouteResult shape returned by POST /api/routes/suggest (lng-first). */
interface RouteResult {
  routeId: string
  requestedDistanceM: number
  distanceM: number
  ascentM: number
  descentM: number
  terrain: 'flat' | 'uphill'
  bbox: [number, number, number, number]
  geometry: { type: 'LineString'; coordinates: number[][] }
  elevationProfile: { distM: number; eleM: number }[]
  start: { lng: number; lat: number; label: string | null }
  distanceWithinTolerance?: boolean
}

type Terrain = 'flat' | 'uphill'
type LocationSource = 'home' | 'current' | 'place'

interface SuggestBody {
  distanceKm: number
  terrain: Terrain
  browserCoord?: { lng: number; lat: number }
  placeText?: string
}

export function RouteSuggester({ hasHome }: { hasHome: boolean }) {
  const t = useT()
  const locale = useLocale()
  const [distanceKm, setDistanceKm] = useState(8)
  const [terrain, setTerrain] = useState<Terrain>('flat')
  const [source, setSource] = useState<LocationSource>(hasHome ? 'home' : 'current')
  const [placeText, setPlaceText] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [route, setRoute] = useState<RouteResult | null>(null)

  /** Promisified navigator.geolocation; converts to lng-first at the boundary. */
  function getBrowserCoord(): Promise<{ lng: number; lat: number }> {
    return new Promise((resolve, reject) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        reject(new Error(t('routes.locUnavailable')))
        return
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const [lng, lat] = fromGeolocation(pos)
          resolve({ lng, lat })
        },
        () => reject(new Error(t('routes.locDenied'))),
        { enableHighAccuracy: true, timeout: 10000 }
      )
    })
  }

  async function handleSuggest() {
    setError(null)
    setLoading(true)
    try {
      const body: SuggestBody = {
        distanceKm,
        terrain,
      }
      if (source === 'current') {
        body.browserCoord = await getBrowserCoord()
      } else if (source === 'place') {
        const text = placeText.trim()
        if (!text) {
          setError(t('routes.typePlace'))
          setLoading(false)
          return
        }
        body.placeText = text
      }
      // source === 'home' sends nothing extra; server resolves from profile.

      const res = await http('/api/routes/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(friendlyApiError(locale, res.status, data?.error, 'routes.suggestFailed'))
        return
      }
      setRoute(data.route as RouteResult)
    } catch {
      setError(friendlyNetworkError(locale))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-5 short-landscape:grid short-landscape:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] short-landscape:grid-rows-[auto_auto_1fr] short-landscape:items-start short-landscape:gap-x-4 short-landscape:gap-y-4 short-landscape:space-y-0">
      <Card className="short-landscape:col-start-1 short-landscape:row-start-1">
        <CardContent className="pt-6 space-y-5">
          {/* Distance */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="route-distance">{t('routes.distance')}</Label>
              <span className="text-sm font-semibold tabular-nums">{distanceKm} km</span>
            </div>
            <input
              id="route-distance"
              type="range"
              min={1}
              max={42}
              step={1}
              value={distanceKm}
              onChange={(e) => setDistanceKm(Number(e.target.value))}
              className="w-full accent-[var(--primary)] h-6"
              aria-valuetext={t('routes.kilometers', { n: distanceKm })}
            />
          </div>

          {/* Terrain — segmented control */}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium leading-none">{t('routes.terrain')}</legend>
            <div
              className="grid grid-cols-2 gap-2"
              role="radiogroup"
              aria-label={t('routes.terrainAria')}
            >
              {(['flat', 'uphill'] as const).map((tr) => (
                <button
                  key={tr}
                  type="button"
                  role="radio"
                  aria-checked={terrain === tr}
                  onClick={() => setTerrain(tr)}
                  className={cn(
                    'h-11 rounded-md border text-sm font-medium transition-colors',
                    terrain === tr
                      ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]'
                      : 'border-[var(--border)] text-[var(--muted-foreground)]'
                  )}
                >
                  {tr === 'flat' ? t('routes.flatter') : t('routes.hillier')}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Location source — segmented control */}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium leading-none">{t('routes.startFrom')}</legend>
            <div
              className="grid grid-cols-3 gap-2"
              role="radiogroup"
              aria-label={t('routes.sourceAria')}
            >
              {([
                { id: 'current' as const, label: t('routes.myLocation') },
                { id: 'home' as const, label: t('routes.home') },
                { id: 'place' as const, label: t('routes.aPlace') },
              ]).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={source === opt.id}
                  disabled={opt.id === 'home' && !hasHome}
                  onClick={() => setSource(opt.id)}
                  className={cn(
                    'h-11 rounded-md border text-sm font-medium transition-colors disabled:opacity-40',
                    source === opt.id
                      ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]'
                      : 'border-[var(--border)] text-[var(--muted-foreground)]'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {source === 'home' && !hasHome && (
              <p className="text-xs text-[var(--muted-foreground)]">
                {t('routes.setHome')}
              </p>
            )}
            {source === 'place' && (
              <div className="space-y-1.5 pt-1">
                <Label htmlFor="route-place" className="sr-only">
                  {t('routes.placeLabel')}
                </Label>
                <Input
                  id="route-place"
                  placeholder={t('routes.placePlaceholder')}
                  value={placeText}
                  onChange={(e) => setPlaceText(e.target.value)}
                  autoComplete="off"
                />
              </div>
            )}
          </fieldset>

          <Button className="w-full h-11" onClick={handleSuggest} disabled={loading}>
            {loading ? t('routes.finding') : t('routes.suggest')}
          </Button>

          {error && (
            <p role="alert" className="text-sm text-[var(--destructive)]">
              {error}
            </p>
          )}
        </CardContent>
      </Card>

      {route && (
        // Portrait: one card (summary, map, profile). Short landscape: the card and
        // its content dissolve (`contents`) so summary + profile sit in the left
        // column under the controls and the map takes the right column.
        <Card className="short-landscape:contents">
          <CardContent className="pt-6 space-y-4 short-landscape:contents">
            <div className="space-y-4 short-landscape:col-start-1 short-landscape:row-start-2 short-landscape:rounded-lg short-landscape:border short-landscape:border-[var(--border)] short-landscape:bg-[var(--card)] short-landscape:p-4 short-landscape:shadow-sm">
              <RouteSummary
                requestedDistanceM={route.requestedDistanceM}
                distanceM={route.distanceM}
                ascentM={route.ascentM}
                descentM={route.descentM}
                terrain={route.terrain}
                startLabel={route.start.label}
                distanceWithinTolerance={route.distanceWithinTolerance}
              />
            </div>
            <div className="short-landscape:sticky short-landscape:top-4 short-landscape:col-start-2 short-landscape:row-span-3 short-landscape:row-start-1 short-landscape:rounded-lg short-landscape:border short-landscape:border-[var(--border)] short-landscape:bg-[var(--card)] short-landscape:p-2 short-landscape:shadow-sm">
              <RouteMapFrame
                geometry={route.geometry}
                bbox={route.bbox}
                summary={{
                  requestedDistanceM: route.requestedDistanceM,
                  distanceM: route.distanceM,
                  ascentM: route.ascentM,
                  descentM: route.descentM,
                  terrain: route.terrain,
                  startLabel: route.start.label,
                  distanceWithinTolerance: route.distanceWithinTolerance,
                }}
              />
            </div>
            {route.elevationProfile.length >= 2 && (
            <div className="short-landscape:col-start-1 short-landscape:row-start-3 short-landscape:rounded-lg short-landscape:border short-landscape:border-[var(--border)] short-landscape:bg-[var(--card)] short-landscape:p-4 short-landscape:shadow-sm">
              <ElevationProfile profile={route.elevationProfile} />
            </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
