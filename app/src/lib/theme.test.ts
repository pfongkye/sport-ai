import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isThemePreference, resolveTheme } from './theme'

describe('resolveTheme', () => {
  it('follows the OS only for system', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })
  it('validates stored values', () => {
    expect(isThemePreference('dark')).toBe(true)
    expect(isThemePreference('blue')).toBe(false)
    expect(isThemePreference(null)).toBe(false)
  })
})

// WCAG 2.x contrast of the design tokens in globals.css, for both themes.
const css = readFileSync(fileURLToPath(new URL('../app/globals.css', import.meta.url)), 'utf8')

function tokens(block: string): Record<string, string> {
  const m = css.match(new RegExp(`${block}\\s*\\{([\\s\\S]*?)\\n\\}`))
  if (!m) throw new Error(`block ${block} not found`)
  return Object.fromEntries([...m[1].matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/g)].map((x) => [x[1], x[2]]))
}
function lum(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function ratio(a: string, b: string) {
  const [x, y] = [lum(a), lum(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

const light = tokens(':root')
const dark = { ...light, ...tokens('\\.dark') }

// [foreground, background, minimum ratio]: 4.5 for text, 3 for UI boundaries and focus rings.
const PAIRS: [string, string, number][] = [
  ['foreground', 'background', 4.5],
  ['card-foreground', 'card', 4.5],
  ['popover-foreground', 'popover', 4.5],
  ['muted-foreground', 'background', 4.5],
  ['muted-foreground', 'card', 4.5],
  ['muted-foreground', 'muted', 4.5],
  ['primary', 'background', 4.5],
  ['primary', 'card', 4.5],
  ['primary', 'muted', 4.5],
  ['primary-foreground', 'primary', 4.5],
  ['secondary-foreground', 'secondary', 4.5],
  ['accent-foreground', 'accent', 4.5],
  ['brand-orange', 'background', 4.5],
  ['brand-orange', 'card', 4.5],
  ['destructive', 'background', 4.5],
  ['destructive', 'card', 4.5],
  ['destructive-foreground', 'destructive', 4.5],
  ['input', 'background', 3],
  ['ring', 'background', 3],
  ['ring', 'card', 3],
]

describe.each([
  ['light', light],
  ['dark', dark],
])('%s theme contrast', (_name, t) => {
  it.each(PAIRS)('%s on %s is at least %s:1', (fg, bg, min) => {
    expect(ratio(t[fg], t[bg])).toBeGreaterThanOrEqual(min)
  })
})
