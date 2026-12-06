'use client'

import { useState } from 'react'
import type { RecipeMealSlot } from '@/lib/nutrition/types'
import { cn } from '@/lib/utils'
import { SLOT_ART } from './ui-state'

/**
 * Recipe picture. The slot gradient plus emoji is always rendered first; once the recipe has a
 * generated image it fades in on top. If the image fails to load the placeholder stays.
 */
export function RecipeArt({
  recipeId,
  slot,
  emoji,
  imageReady = false,
  className,
}: {
  recipeId: string
  slot: RecipeMealSlot
  emoji: string | null
  imageReady?: boolean
  className?: string
}) {
  const art = SLOT_ART[slot]
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  return (
    <div
      aria-hidden
      data-testid="recipe-art"
      data-image={imageReady && loaded && !failed ? 'loaded' : 'placeholder'}
      className={cn('relative flex items-center justify-center overflow-hidden bg-gradient-to-br', art.gradient, className)}
    >
      <span className="text-5xl drop-shadow-sm">{emoji ?? art.emoji}</span>
      {imageReady && !failed && (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated API route, not optimisable by next/image
        <img
          src={`/api/nutrition/image/${recipeId}`}
          alt=""
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={cn(
            'absolute inset-0 h-full w-full object-cover transition-opacity duration-500',
            loaded ? 'opacity-100' : 'opacity-0'
          )}
        />
      )}
    </div>
  )
}
