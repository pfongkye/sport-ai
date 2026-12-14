import type { CSSProperties } from 'react'

/**
 * The full-screen overlay is shown in landscape. When the device is still held in portrait after
 * the browser's own full screen and orientation lock were tried (iPhone supports neither for
 * anything but video; Android may refuse the lock), the content is turned 90 degrees clockwise.
 * Rotating is only needed while the viewport is portrait on a phone-sized touch screen (`phone`:
 * coarse pointer and a narrow viewport, by media query); desktop windows and tablets stay unrotated.
 * A phone turned by hand drops the portrait state.
 */
export function needsRotation(portrait: boolean, lockSettled: boolean, phone = true): boolean {
  return portrait && lockSettled && phone
}

/**
 * Box that holds the overlay content. Rotated: its layout size is the viewport swapped
 * (width = viewport height, height = viewport width), so everything inside, including Recharts'
 * ResponsiveContainer, measures a real landscape box; the transform only turns it. The turn is
 * about the top left corner, then the box is moved right by one viewport width to fill the screen.
 */
export function fullscreenBoxStyle(rotated: boolean): CSSProperties {
  if (!rotated) return { position: 'absolute', inset: 0 }
  return {
    position: 'absolute',
    top: 0,
    left: '100dvw',
    width: '100dvh',
    height: '100dvw',
    transformOrigin: '0 0',
    transform: 'rotate(90deg)',
  }
}
