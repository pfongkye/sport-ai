'use client'

import { Heart } from 'lucide-react'
import { useT } from '@/lib/i18n/client'
import { cn } from '@/lib/utils'

export function LikeButton({
  title,
  liked,
  onToggle,
  className,
}: {
  title: string
  liked: boolean
  onToggle: () => void
  className?: string
}) {
  const t = useT()
  return (
    <button
      type="button"
      aria-pressed={liked}
      aria-label={liked ? t('nutrition.unlike', { title }) : t('nutrition.like', { title })}
      onClick={onToggle}
      className={cn(
        'flex h-11 w-11 items-center justify-center rounded-full bg-[var(--background)]/90 shadow-sm',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]',
        className
      )}
    >
      <Heart
        className={cn('h-5 w-5', liked ? 'fill-rose-500 text-rose-500' : 'text-[var(--muted-foreground)]')}
        aria-hidden
      />
    </button>
  )
}
