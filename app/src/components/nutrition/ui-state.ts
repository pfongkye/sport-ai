import type { RecipeMacros, RecipeMealSlot } from '@/lib/nutrition/types'

/** Returns a new set with `id` liked or not. Never mutates the input. */
export function withLike(liked: ReadonlySet<string>, id: string, want: boolean): Set<string> {
  const next = new Set(liked)
  if (want) next.add(id)
  else next.delete(id)
  return next
}

/**
 * Optimistic like: apply the change at once, send it, and put it back if the request fails.
 * Resolves to whether the server accepted the change.
 */
export async function optimisticLike(
  id: string,
  want: boolean,
  apply: (id: string, liked: boolean) => void,
  send: (id: string, want: boolean) => Promise<boolean>
): Promise<boolean> {
  apply(id, want)
  let ok = false
  try {
    ok = await send(id, want)
  } catch {
    ok = false
  }
  if (!ok) apply(id, !want)
  return ok
}

/** Share of a target reached, clamped to 0..1 for drawing a ring. */
export function ringFraction(value: number, target: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(target) || target <= 0 || value <= 0) return 0
  return Math.min(1, value / target)
}

/** Sum of the macros of the recipes picked for the day. */
export function sumMacros(items: ReadonlyArray<RecipeMacros | null | undefined>): RecipeMacros {
  const total: RecipeMacros = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
  for (const m of items) {
    if (!m) continue
    total.kcal += m.kcal
    total.protein_g += m.protein_g
    total.carbs_g += m.carbs_g
    total.fat_g += m.fat_g
  }
  return total
}

/** Tailwind gradient classes and fallback emoji for the Phase 1 image placeholder. */
export const SLOT_ART: Record<RecipeMealSlot, { gradient: string; emoji: string }> = {
  pre: { gradient: 'from-amber-300 via-orange-300 to-rose-300', emoji: '🍌' },
  during: { gradient: 'from-sky-300 via-cyan-300 to-emerald-300', emoji: '🍯' },
  post: { gradient: 'from-fuchsia-300 via-pink-300 to-orange-300', emoji: '🥤' },
  main: { gradient: 'from-lime-300 via-emerald-300 to-teal-300', emoji: '🥗' },
}
