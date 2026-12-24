'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * Lets a chart's tooltip be closed. Recharts keeps the tooltip after a tap until the pointer
 * moves over the chart again, so on a phone it stayed open when the athlete tapped elsewhere.
 *
 * Put `ref` and the three handlers on the element that wraps the chart and pass `tooltipActive`
 * to `<Tooltip active={...}>`. The tooltip is hidden by a press outside the wrapper or by Escape
 * (WCAG 1.4.13, dismissible), and comes back as soon as the athlete touches the chart again.
 */
export function useChartTooltipDismiss<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = ref.current
      if (el && e.target instanceof Node && !el.contains(e.target)) setDismissed(true)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDismissed(true)
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  const reopen = () => setDismissed(false)
  return {
    ref,
    /** `false` hides the tooltip; `undefined` leaves Recharts in charge (hover or touch). */
    tooltipActive: dismissed ? false : undefined,
    handlers: { onPointerDownCapture: reopen, onPointerMove: reopen, onTouchStartCapture: reopen },
  }
}
