import type { RecipeMealSlot } from '@/lib/nutrition/types'
import { cn } from '@/lib/utils'
import { SLOT_ART } from './ui-state'

/** Phase 1 image placeholder: slot gradient plus the recipe emoji. AI-generated images replace it later. */
export function RecipeArt({
  slot,
  emoji,
  className,
}: {
  slot: RecipeMealSlot
  emoji: string | null
  className?: string
}) {
  const art = SLOT_ART[slot]
  return (
    <div
      aria-hidden
      className={cn('flex items-center justify-center bg-gradient-to-br', art.gradient, className)}
    >
      <span className="text-5xl drop-shadow-sm">{emoji ?? art.emoji}</span>
    </div>
  )
}
