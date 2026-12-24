import Image from 'next/image'
import { cn } from '@/lib/utils'

/**
 * SportAI badge (runner in a circle). The artwork has its own navy background, so it
 * keeps a rounded dark tile on both themes. Decorative: the brand name is next to it as text.
 */
export function BrandMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <Image
      src="/brand/mark.png"
      alt=""
      width={size}
      height={size}
      className={cn('shrink-0 rounded-lg', className)}
    />
  )
}

/** Full lockup (badge, SPORT IA, tagline) for the login and onboarding pages. */
export function BrandLogo({ size = 160, className }: { size?: number; className?: string }) {
  return (
    <Image
      src="/brand/logo.png"
      alt=""
      width={size}
      height={size}
      priority
      className={cn('rounded-2xl shadow-lg', className)}
    />
  )
}
