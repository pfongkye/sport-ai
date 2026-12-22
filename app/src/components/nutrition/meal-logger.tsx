'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { http } from '@/lib/http'
import { useLocale, useT } from '@/lib/i18n/client'
import { friendlyApiError, friendlyNetworkError } from '@/lib/i18n/friendly-error'
import type { IntakeVsTarget } from '@/lib/nutrition/service'
import type { MealType, NutritionLog } from '@/types/database'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { IntakeProgress, LoggedMeals } from './intake-progress'
import { MealItemsEditor, type DraftItem } from './meal-items-editor'
import { prepareMealPhoto } from './meal-photo'

type Phase = 'idle' | 'analyzing' | 'review' | 'saving'

interface DayLog {
  logs: NutritionLog[]
  progress: IntakeVsTarget
}

interface AnalyzedItem {
  name: string
  label?: string
  grams: number
  confidence: number
  macros: DraftItem['macros']
  matched: boolean
}

let seq = 0
const toDraft = (i: AnalyzedItem): DraftItem => ({
  key: `a-${++seq}`,
  name: i.name,
  label: i.label,
  grams: i.grams,
  confidence: i.confidence,
  macros: i.macros,
  baseGrams: i.grams,
  matched: i.matched,
  fresh: false,
  confirmed: false,
})

/** Log a meal by typing or by photo, review and edit the foods, confirm, and see intake against today's target. */
export function MealLogger() {
  const t = useT()
  const locale = useLocale()
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [items, setItems] = useState<DraftItem[]>([])
  const [source, setSource] = useState<'text' | 'photo'>('text')
  const [mealType, setMealType] = useState<MealType | null>(null)
  const [day, setDay] = useState<DayLog | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const failure = useCallback(
    async (res: Response | null, fallback: Parameters<typeof t>[0]) => {
      if (!res) return friendlyNetworkError(locale)
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null
      return friendlyApiError(locale, res.status, body?.error, fallback)
    },
    [locale]
  )

  const load = useCallback(async () => {
    try {
      const res = await http('/api/nutrition/log')
      if (!res.ok) throw new Error('load')
      setDay((await res.json()) as DayLog)
    } catch {
      setError(t('nutrition.log.loadError'))
    }
  }, [t])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch of today's intake
    void load()
  }, [load])

  async function analyze(init: RequestInit, src: 'text' | 'photo') {
    setError(null)
    setPhase('analyzing')
    let res: Response | null = null
    try {
      res = await http('/api/nutrition/analyze', { method: 'POST', ...init })
    } catch {
      res = null
    }
    if (!res || !res.ok) {
      setError(await failure(res, 'nutrition.log.analyzeError'))
      setPhase('idle')
      return
    }
    const data = (await res.json()) as { items: AnalyzedItem[] }
    setItems(data.items.map(toDraft))
    setSource(src)
    setPhase('review')
  }

  const analyzeText = () => {
    const value = text.trim()
    if (!value) return
    void analyze(
      { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: value }) },
      'text'
    )
  }

  async function onPhoto(file: File) {
    setError(null)
    setPhase('analyzing')
    let blob: Blob
    try {
      blob = await prepareMealPhoto(file)
    } catch {
      setError(t('nutrition.log.photoError'))
      setPhase('idle')
      return
    }
    const form = new FormData()
    form.append('image', blob, 'meal.jpg')
    await analyze({ body: form }, 'photo')
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) void onPhoto(file)
  }

  async function confirm() {
    setError(null)
    setPhase('saving')
    let res: Response | null = null
    try {
      res = await http('/api/nutrition/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map((i) => ({ name: i.name.trim(), label: i.label, grams: i.grams, confidence: i.confidence })),
          meal_type: mealType,
          source,
        }),
      })
    } catch {
      res = null
    }
    if (!res || !res.ok) {
      setError(await failure(res, 'nutrition.log.saveError'))
      setPhase('review')
      return
    }
    setItems([])
    setText('')
    setMealType(null)
    setPhase('idle')
    await load()
  }

  async function remove(id: string) {
    setError(null)
    setDeletingId(id)
    let res: Response | null = null
    try {
      res = await http(`/api/nutrition/log?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    } catch {
      res = null
    }
    setDeletingId(null)
    if (!res || !res.ok) {
      setError(await failure(res, 'nutrition.log.deleteError'))
      return
    }
    await load()
  }

  const busy = phase === 'analyzing' || phase === 'saving'

  return (
    <Card data-testid="meal-logger">
      <CardContent className="space-y-4 p-4">
        <div>
          <h2 className="text-lg font-semibold text-[var(--foreground)]">{t('nutrition.log.title')}</h2>
          <p className="text-xs text-[var(--muted-foreground)]">{t('nutrition.log.help')}</p>
        </div>

        {(phase === 'idle' || phase === 'analyzing') && (
          <div className="space-y-2">
            <label htmlFor="meal-text" className="text-xs font-medium text-[var(--muted-foreground)]">
              {t('nutrition.log.textLabel')}
            </label>
            <textarea
              id="meal-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
              rows={2}
              maxLength={1000}
              placeholder={t('nutrition.log.textPlaceholder')}
              className="block w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" className="min-h-11" disabled={busy || !text.trim()} onClick={analyzeText}>
                {t('nutrition.log.analyze')}
              </Button>
              <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => cameraRef.current?.click()}>
                <span aria-hidden>📷</span> {t('nutrition.log.photoTake')}
              </Button>
              <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => galleryRef.current?.click()}>
                <span aria-hidden>🖼️</span> {t('nutrition.log.photoChoose')}
              </Button>
              {/* capture forces the camera on phones, so the gallery needs its own input without it */}
              <input
                ref={cameraRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                className="hidden"
                data-testid="meal-photo-camera"
                onChange={onPick}
              />
              <input
                ref={galleryRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                className="hidden"
                data-testid="meal-photo-gallery"
                onChange={onPick}
              />
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">{t('nutrition.log.photoHelp')}</p>
            {phase === 'analyzing' && (
              <p role="status" className="text-sm text-[var(--muted-foreground)]" data-testid="meal-analyzing">
                {t('nutrition.log.analyzing')}
              </p>
            )}
          </div>
        )}

        {(phase === 'review' || phase === 'saving') && (
          <MealItemsEditor
            items={items}
            mealType={mealType}
            saving={phase === 'saving'}
            onChange={setItems}
            onMealType={setMealType}
            onConfirm={() => void confirm()}
            onCancel={() => {
              setItems([])
              setError(null)
              setPhase('idle')
            }}
          />
        )}

        {error && (
          <p role="alert" className="text-sm text-[var(--destructive)]" data-testid="meal-error">
            {error}
          </p>
        )}

        {day && (
          <>
            <IntakeProgress progress={day.progress} />
            <LoggedMeals logs={day.logs} deletingId={deletingId} onDelete={(id) => void remove(id)} />
          </>
        )}
      </CardContent>
    </Card>
  )
}
