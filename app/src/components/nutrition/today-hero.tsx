'use client'

import { useLocale, useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { DailyTargets, SlotTarget } from '@/lib/nutrition/day-type'
import { formatRange } from '@/lib/nutrition/format'
import type { NutritionDayType, RecipeMacros, RecipeMealSlot } from '@/lib/nutrition/types'
import { Card, CardContent } from '@/components/ui/card'
import { TargetsCard } from './targets-card'

export interface TimelineSlot {
  slot: RecipeMealSlot
  target: SlotTarget
}

export function TodayHero({
  dayType,
  timeline,
  planned,
  daily,
}: {
  dayType: NutritionDayType
  timeline: TimelineSlot[]
  planned: RecipeMacros
  daily: DailyTargets
}) {
  const t = useT()
  const locale = useLocale()
  return (
    <Card className="overflow-hidden">
      <CardContent className="space-y-4 p-4">
        <div className="space-y-1">
          <span
            data-testid="day-type-chip"
            className="inline-flex items-center rounded-full bg-[var(--primary)]/10 px-3 py-1 text-xs font-semibold text-[var(--primary)]"
          >
            {t(`nutrition.dayType.${dayType}` as DictKey)}
          </span>
          <p className="text-sm text-[var(--muted-foreground)]">
            {t(`nutrition.dayTypeHelp.${dayType}` as DictKey)}
          </p>
        </div>

        <div>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
            {t('nutrition.timeline')}
          </h2>
          <ol className="flex items-stretch gap-2" data-testid="fuel-timeline">
            {timeline.map((s) => (
              <li
                key={s.slot}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border)] px-2 py-2 text-center"
              >
                <p className="truncate text-xs font-medium text-[var(--foreground)]">
                  {t(`nutrition.slot.${s.slot}` as DictKey)}
                </p>
                <p className="break-words text-[11px] text-[var(--muted-foreground)]" data-testid={`slot-range-${s.slot}`}>
                  {s.target.carbs.grams
                    ? t('nutrition.targets.slotCarbs', {
                        range: t('nutrition.targets.rangeG', { range: formatRange(s.target.carbs.grams, locale, true) }),
                      })
                    : t('nutrition.targets.slotCarbs', {
                        range: t('nutrition.targets.rangeGKg', { range: formatRange(s.target.carbs.perKg, locale) }),
                      })}
                </p>
              </li>
            ))}
          </ol>
        </div>

        <TargetsCard daily={daily} planned={planned} />
      </CardContent>
    </Card>
  )
}
