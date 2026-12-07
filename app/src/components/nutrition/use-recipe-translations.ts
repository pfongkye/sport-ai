'use client'

import { useEffect, useRef, useState } from 'react'
import { http } from '@/lib/http'
import { useLocale } from '@/lib/i18n/client'
import type { RecipeTranslation } from '@/lib/nutrition/translations'

export type ReadyTranslation = Pick<RecipeTranslation, 'title' | 'description' | 'ingredients' | 'steps'>

const POLL_MS = 4000
const MAX_POLLS = 15

interface PollItem extends Partial<ReadyTranslation> {
  id: string
  ready: boolean
}

/**
 * Recipes without text in the user's language are translated in the background after the page
 * loads. Polls GET /api/nutrition/translations for the pending ids (a few times, then gives up) and
 * returns the translations that arrived so the view can swap them in. No polling when nothing is pending.
 */
export function useRecipeTranslations(pendingIds: string[]): ReadonlyMap<string, ReadyTranslation> {
  const locale = useLocale()
  const [ready, setReady] = useState<Map<string, ReadyTranslation>>(() => new Map())
  const readyRef = useRef(ready)
  useEffect(() => {
    readyRef.current = ready
  }, [ready])
  const key = [...new Set(pendingIds)].sort().join(',')

  useEffect(() => {
    let polls = 0
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      const missing = key.split(',').filter((id) => id && !readyRef.current.has(id))
      if (stopped || missing.length === 0 || polls >= MAX_POLLS) return
      polls++
      try {
        const res = await http(`/api/nutrition/translations?ids=${missing.slice(0, 20).join(',')}&locale=${locale}`)
        if (res.ok) {
          const { items } = (await res.json()) as { items?: PollItem[] }
          const done = (items ?? []).filter(
            (i): i is PollItem & ReadyTranslation => i.ready && !!i.title && !!i.ingredients && !!i.steps
          )
          if (!stopped && done.length) {
            setReady((prev) => {
              const next = new Map(prev)
              for (const i of done) {
                next.set(i.id, { title: i.title, description: i.description ?? null, ingredients: i.ingredients, steps: i.steps })
              }
              return next
            })
          }
        }
      } catch {
        // transient network error: try again on the next tick
      }
      if (!stopped) timer = setTimeout(tick, POLL_MS)
    }
    if (key) timer = setTimeout(tick, POLL_MS)
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [key, locale])

  return ready
}
