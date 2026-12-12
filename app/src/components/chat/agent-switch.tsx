'use client'

import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/client'

export type ChatAgent = 'coach' | 'analyst'

interface AgentSwitchProps {
  value: ChatAgent
  disabled: boolean
  onChange: (agent: ChatAgent) => void
}

const OPTIONS: { value: ChatAgent; label: 'coach.agentCoach' | 'coach.agentAnalyst' }[] = [
  { value: 'coach', label: 'coach.agentCoach' },
  { value: 'analyst', label: 'coach.agentAnalyst' },
]

/** Picks which agent answers the next message: the coach, or the run data analyst. */
export function AgentSwitch({ value, disabled, onChange }: AgentSwitchProps) {
  const t = useT()
  return (
    <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 md:px-6 py-2">
      <span className="text-xs text-[var(--muted-foreground)]">{t('coach.agentLabel')}</span>
      <div role="radiogroup" aria-label={t('coach.agentLabel')} className="inline-flex rounded-lg bg-[var(--muted)] p-0.5">
        {OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              'min-h-9 rounded-md px-3 text-sm font-medium transition-colors disabled:opacity-60',
              value === o.value
                ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            )}
          >
            {t(o.label)}
          </button>
        ))}
      </div>
    </div>
  )
}
