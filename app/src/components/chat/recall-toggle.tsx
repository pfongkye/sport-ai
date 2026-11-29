'use client'

import { useT } from '@/lib/i18n/client'

interface RecallToggleProps {
  checked: boolean
  disabled: boolean
  onChange: (next: boolean) => void
}

export function RecallToggle({ checked, disabled, onChange }: RecallToggleProps) {
  const t = useT()
  return (
    <label
      htmlFor="chat-recall-toggle"
      className="flex min-h-11 items-start gap-3 rounded-lg border border-[var(--border)] px-3 py-2"
    >
      <input
        id="chat-recall-toggle"
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-describedby="chat-recall-help"
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-6 w-6 shrink-0 accent-[var(--primary)]"
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[var(--foreground)]">{t('coach.recallLabel')}</span>
        <span id="chat-recall-help" className="block text-xs text-[var(--muted-foreground)]">
          {checked
            ? t('coach.recallOn')
            : t('coach.recallOff')}
        </span>
      </span>
    </label>
  )
}
