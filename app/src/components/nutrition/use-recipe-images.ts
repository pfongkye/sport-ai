'use client'

import { useEffect, useRef, useState } from 'react'
import { http } from '@/lib/http'

const POLL_MS = 4000
const MAX_POLLS = 15

/**
 * Tracks which recipes have a generated image. Images are generated in the background after the
 * page loads, so ids without one are polled (a few times) and added when ready.
 */
export function useRecipeImages(ids: string[], initialReady: string[]): ReadonlySet<string> {
  const [ready, setReady] = useState<Set<string>>(() => new Set(initialReady))
  const readyRef = useRef(ready)
  useEffect(() => {
    readyRef.current = ready
  }, [ready])
  const key = [...new Set(ids)].sort().join(',')

  useEffect(() => {
    let polls = 0
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      const missing = key.split(',').filter((id) => id && !readyRef.current.has(id))
      if (stopped || missing.length === 0 || polls >= MAX_POLLS) return
      polls++
      try {
        const res = await http(`/api/nutrition/image?ids=${missing.slice(0, 20).join(',')}`)
        if (res.ok) {
          const { ready: done } = (await res.json()) as { ready?: string[] }
          if (!stopped && done?.length) setReady((prev) => new Set([...prev, ...done]))
        }
      } catch {
        // transient network error: try again on the next tick
      }
      if (!stopped) timer = setTimeout(tick, POLL_MS)
    }
    timer = setTimeout(tick, POLL_MS)
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [key])

  return ready
}
