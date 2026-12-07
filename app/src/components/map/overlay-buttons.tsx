import type { Ref } from 'react'

export const ICON_BUTTON =
  'flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-900 shadow-md ring-1 ring-black/10 active:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]'

/** Classes for the fullscreen dialog container (fixed overlay) and its inline counterpart. */
export const OVERLAY_OPEN_CLASS =
  'map-overlay-in fixed inset-0 z-[100] h-dvh w-screen overscroll-contain bg-[var(--background)] [&_.maplibregl-ctrl-top-right]:mt-[max(env(safe-area-inset-top),0.75rem)] [&_.maplibregl-ctrl-top-right]:mr-[max(env(safe-area-inset-right),0.5rem)]'

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

interface OverlayButtonProps {
  label: string
  onClick: () => void
  buttonRef?: Ref<HTMLButtonElement>
  className?: string
}

export function ExpandButton({ label, onClick, buttonRef, className = '' }: OverlayButtonProps) {
  return (
    <button ref={buttonRef} type="button" onClick={onClick} aria-label={label} className={`${ICON_BUTTON} ${className}`}>
      <Icon>
        <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
      </Icon>
    </button>
  )
}

export function CloseButton({ label, onClick, buttonRef, className = '' }: OverlayButtonProps) {
  return (
    <button ref={buttonRef} type="button" onClick={onClick} aria-label={label} className={`${ICON_BUTTON} ${className}`}>
      <Icon>
        <path d="M18 6 6 18M6 6l12 12" />
      </Icon>
    </button>
  )
}

export function FitButton({ label, onClick, className = '' }: OverlayButtonProps) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className={`${ICON_BUTTON} ${className}`}>
      <Icon>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
      </Icon>
    </button>
  )
}
