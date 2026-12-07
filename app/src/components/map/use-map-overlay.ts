'use client'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  isMapHistoryState,
  trapTabTarget,
  withMapHistoryState,
  withoutMapHistoryState,
} from '../routes/map-overlay'

const FOCUSABLE =
  'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Open/close state and accessibility for a map card that turns into a fixed
 * full-screen overlay without remounting the map.
 *
 * Back button: opening pushes a history entry marked in history.state; Back
 * (popstate) closes. closeMap() calls history.back() so the entry is popped
 * rather than left behind. Also: body scroll lock, focus into the dialog on
 * open and back to the trigger on close, Escape, and a Tab focus trap.
 */
export function useMapOverlay() {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const wasOpenRef = useRef(false)

  // A reload on the marked entry would leave a stale marker: clear it so the
  // page shows normally and Back leaves the page as usual.
  useEffect(() => {
    if (isMapHistoryState(window.history.state)) {
      window.history.replaceState(withoutMapHistoryState(window.history.state), '')
    }
  }, [])

  // System Back closes the overlay (and Forward onto the marked entry reopens it).
  useEffect(() => {
    const onPop = (e: PopStateEvent) => setOpen(isMapHistoryState(e.state))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const openMap = useCallback(() => {
    window.history.pushState(withMapHistoryState(window.history.state), '')
    setOpen(true)
  }, [])

  const closeMap = useCallback(() => {
    if (isMapHistoryState(window.history.state))
      window.history.back() // popstate closes
    else setOpen(false)
  }, [])

  // Scroll lock; restored on close and unmount.
  useEffect(() => {
    if (!open) return
    const { style } = document.body
    const prev = { overflow: style.overflow, overscroll: style.overscrollBehavior }
    style.overflow = 'hidden'
    style.overscrollBehavior = 'none'
    return () => {
      style.overflow = prev.overflow
      style.overscrollBehavior = prev.overscroll
    }
  }, [open])

  // Focus into the dialog on open, back to the expand button on close.
  useEffect(() => {
    if (open) closeRef.current?.focus()
    else if (wasOpenRef.current) triggerRef.current?.focus()
    wasOpenRef.current = open
  }, [open])

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      closeMap()
      return
    }
    if (e.key !== 'Tab' || !dialogRef.current) return
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null || el === document.activeElement
    )
    const target = trapTabTarget(
      items.length,
      items.indexOf(document.activeElement as HTMLElement),
      e.shiftKey
    )
    if (target !== null) {
      e.preventDefault()
      items[target]?.focus()
    }
  }

  return { open, openMap, closeMap, onKeyDown, triggerRef, closeRef, dialogRef }
}
