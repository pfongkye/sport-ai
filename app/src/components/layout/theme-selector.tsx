'use client'

import { useSyncExternalStore } from 'react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import { THEME_PREFERENCES, THEME_STORAGE_KEY, isThemePreference, resolveTheme, type ThemePreference } from '@/lib/theme'

const EVENT = 'sportai-theme-change'
const LABELS: Record<ThemePreference, DictKey> = {
  light: 'theme.light',
  dark: 'theme.dark',
  system: 'theme.system',
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(EVENT, cb)
    window.removeEventListener('storage', cb)
  }
}

function readPreference(): ThemePreference {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY)
    return isThemePreference(v) ? v : 'system'
  } catch {
    return 'system'
  }
}

function apply(pref: ThemePreference) {
  try {
    if (pref === 'system') localStorage.removeItem(THEME_STORAGE_KEY)
    else localStorage.setItem(THEME_STORAGE_KEY, pref)
  } catch {
    // Private mode: the choice applies to this page view only.
  }
  const dark = resolveTheme(pref, window.matchMedia('(prefers-color-scheme: dark)').matches) === 'dark'
  document.documentElement.classList.toggle('dark', dark)
  window.dispatchEvent(new Event(EVENT))
}

const ICONS: Record<ThemePreference, React.ReactNode> = {
  light: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </>
  ),
  dark: <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />,
  system: (
    <>
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </>
  ),
}

/** Light / Dark / System switch. The choice is stored per device in localStorage. */
export function ThemeSelector({ className }: { className?: string }) {
  const t = useT()
  const pref = useSyncExternalStore(subscribe, readPreference, () => 'system' as ThemePreference)

  return (
    <div role="group" aria-label={t('theme.label')} className={cn('flex gap-1 rounded-lg border border-[var(--border)] bg-[var(--muted)] p-1', className)}>
      {THEME_PREFERENCES.map((p) => (
        <button
          key={p}
          type="button"
          aria-pressed={pref === p}
          onClick={() => apply(p)}
          className={cn(
            'flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]',
            pref === p
              ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          )}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0" aria-hidden>
            {ICONS[p]}
          </svg>
          {t(LABELS[p])}
        </button>
      ))}
    </div>
  )
}
