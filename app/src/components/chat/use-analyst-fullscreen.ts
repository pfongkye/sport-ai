'use client'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { trapTabTarget } from '../routes/map-overlay'
import { needsRotation } from '@/lib/ai/analyst/fullscreen-layout'

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'
/** `lock` is missing from TypeScript's DOM types (not on every browser, so always feature-detected). */
type LockableOrientation = ScreenOrientation & { lock?: (o: 'landscape') => Promise<void> }
const PORTRAIT = '(orientation: portrait)'
const PHONE = '(pointer: coarse) and (max-width: 600px)'
/** Wait this long for the orientation change after a lock that was accepted. */
const LOCK_SETTLE_MS = 400

/**
 * Full-screen overlay for an analyst chart or table. One code path for every device, enhanced by
 * feature detection (no user-agent check): the overlay always covers the window; when the browser
 * has the Fullscreen API it also goes full screen, and when it has Screen Orientation lock it asks
 * for landscape. If the viewport is still portrait after that (iPhone has neither for non-video
 * elements, Android may refuse the lock) `rotated` turns the content 90 degrees by CSS.
 * Also: body scroll lock, focus into the overlay and back to the button, Escape, Tab trap, and
 * closing when the user leaves browser full screen by themselves.
 */
export function useAnalystFullscreen() {
  const [open, setOpen] = useState(false)
  const [portrait, setPortrait] = useState(false)
  const [phone, setPhone] = useState(false)
  const [lockSettled, setLockSettled] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const wasOpenRef = useRef(false)

  const openFs = useCallback(() => {
    setLockSettled(false)
    setPortrait(window.matchMedia(PORTRAIT).matches)
    setPhone(window.matchMedia(PHONE).matches)
    setOpen(true)
  }, [])
  const closeFs = useCallback(() => setOpen(false), [])

  // Follow the physical orientation while open: turning the phone drops (or applies) the rotation.
  useEffect(() => {
    if (!open) return
    const mq = window.matchMedia(PORTRAIT)
    const pq = window.matchMedia(PHONE)
    const onChange = () => {
      setPortrait(mq.matches)
      setPhone(pq.matches)
    }
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [open])

  // Browser full screen and landscape lock, each only when the browser has it; failures are ignored.
  useEffect(() => {
    if (!open) return
    let cancelled = false
    let entered = false
    const el = dialogRef.current
    const onFsChange = () => {
      if (document.fullscreenElement) entered = true
      else if (entered) setOpen(false) // the user left browser full screen
    }
    document.addEventListener('fullscreenchange', onFsChange)
    ;(async () => {
      try {
        if (el && typeof el.requestFullscreen === 'function') await el.requestFullscreen()
      } catch {
        /* refused: the overlay still covers the window */
      }
      try {
        const o = typeof screen !== 'undefined' ? (screen.orientation as LockableOrientation | undefined) : undefined
        if (!cancelled && o && typeof o.lock === 'function') {
          await o.lock('landscape')
          // Accepted: the viewport may still report portrait for a moment, so wait for the change.
          if (!cancelled && window.matchMedia(PORTRAIT).matches) {
            await new Promise<void>((resolve) => {
              const done = () => {
                clearTimeout(timer)
                o.removeEventListener('change', done)
                resolve()
              }
              const timer = setTimeout(done, LOCK_SETTLE_MS)
              o.addEventListener('change', done)
            })
          }
        }
      } catch {
        /* refused or unsupported: the CSS rotation takes over */
      }
      if (!cancelled) setLockSettled(true)
    })()
    return () => {
      cancelled = true
      document.removeEventListener('fullscreenchange', onFsChange)
      try {
        const o = typeof screen !== 'undefined' ? screen.orientation : undefined
        if (o && typeof o.unlock === 'function') o.unlock()
      } catch {
        /* nothing locked */
      }
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        document.exitFullscreen().catch(() => {})
      }
    }
  }, [open])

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

  // Focus into the overlay on open, back to the button on close.
  useEffect(() => {
    if (open) closeRef.current?.focus()
    else if (wasOpenRef.current) triggerRef.current?.focus()
    wasOpenRef.current = open
  }, [open])

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      closeFs()
      return
    }
    if (e.key !== 'Tab' || !dialogRef.current) return
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null || el === document.activeElement
    )
    const target = trapTabTarget(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey)
    if (target !== null) {
      e.preventDefault()
      items[target]?.focus()
    }
  }

  return { open, openFs, closeFs, onKeyDown, triggerRef, closeRef, dialogRef, rotated: needsRotation(portrait, lockSettled, phone) }
}
