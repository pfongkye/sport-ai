export type ThemePreference = 'light' | 'dark' | 'system'

export const THEME_STORAGE_KEY = 'sportai-theme'
export const THEME_PREFERENCES: ThemePreference[] = ['light', 'dark', 'system']

export function isThemePreference(v: unknown): v is ThemePreference {
  return v === 'light' || v === 'dark' || v === 'system'
}

/** Resolves a stored preference to the theme actually shown. */
export function resolveTheme(pref: ThemePreference, systemDark: boolean): 'light' | 'dark' {
  return pref === 'system' ? (systemDark ? 'dark' : 'light') : pref
}

/**
 * Runs in <head> before first paint so a dark user never sees a light flash.
 * Keep in sync with resolveTheme(). Failing to read storage falls back to the OS setting.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('${THEME_STORAGE_KEY}');var d=p==='dark'||((p!=='light')&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`
