'use client'

import { useT } from '@/lib/i18n/client'
import type { DictKey } from '@/lib/i18n/dictionaries/en'
import type { FoodMacros } from '@/lib/nutrition/food-composition'
import type { MealType } from '@/types/database'
import { Button } from '@/components/ui/button'

const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack', 'pre-workout', 'post-workout']

/** Below this the model was unsure of the portion: the athlete must confirm it before saving. */
export const LOW_CONFIDENCE = 0.6

export interface DraftItem {
  key: string
  /** What the server matches on (English from the model). */
  name: string
  /** Localized display text from the analysis; dropped as soon as the athlete edits the name. */
  label?: string
  grams: number
  confidence: number
  /** Macros for `baseGrams` of this food as returned by the server; null when unknown or not yet calculated. */
  macros: FoodMacros | null
  baseGrams: number
  matched: boolean
  /** Renamed or added by the athlete: macros come from the server on save. */
  fresh: boolean
  confirmed: boolean
}

/** Pure: preview macros of an item, scaled linearly to the edited grams. Null when not known client side. */
export function previewMacros(item: DraftItem): FoodMacros | null {
  if (!item.macros || item.fresh || item.baseGrams <= 0) return null
  const k = item.grams / item.baseGrams
  return {
    kcal: item.macros.kcal * k,
    protein_g: item.macros.protein_g * k,
    carbs_g: item.macros.carbs_g * k,
    fat_g: item.macros.fat_g * k,
    fiber_g: item.macros.fiber_g * k,
  }
}

export const needsConfirmation = (i: DraftItem) => i.confidence < LOW_CONFIDENCE && !i.confirmed

export function newDraftItem(): DraftItem {
  return {
    key: `new-${Math.random().toString(36).slice(2)}`,
    name: '',
    grams: 100,
    confidence: 1,
    macros: null,
    baseGrams: 100,
    matched: false,
    fresh: true,
    confirmed: true,
  }
}

export function MealItemsEditor({
  items,
  mealType,
  saving,
  onChange,
  onMealType,
  onConfirm,
  onCancel,
}: {
  items: DraftItem[]
  mealType: MealType | null
  saving: boolean
  onChange: (items: DraftItem[]) => void
  onMealType: (m: MealType | null) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  const t = useT()
  const patch = (key: string, p: Partial<DraftItem>) =>
    onChange(items.map((i) => (i.key === key ? { ...i, ...p } : i)))

  const known = items.map(previewMacros)
  const total = known.reduce(
    (acc, m) => ({
      kcal: acc.kcal + (m?.kcal ?? 0),
      protein_g: acc.protein_g + (m?.protein_g ?? 0),
      carbs_g: acc.carbs_g + (m?.carbs_g ?? 0),
      fat_g: acc.fat_g + (m?.fat_g ?? 0),
    }),
    { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
  )
  const anyPending = items.some((i) => i.fresh && i.name.trim())
  const blocked = items.some(needsConfirmation)
  const valid = items.length > 0 && items.every((i) => i.name.trim() && i.grams >= 1)
  const g = t('nutrition.unit.g')

  return (
    <section className="space-y-3" aria-labelledby="meal-review-title" data-testid="meal-review">
      <div>
        <h3 id="meal-review-title" className="font-semibold text-[var(--foreground)]">
          {t('nutrition.log.reviewTitle')}
        </h3>
        <p className="text-xs text-[var(--muted-foreground)]">{t('nutrition.log.reviewHelp')}</p>
      </div>

      <ul className="space-y-2">
        {items.map((item, idx) => {
          const m = known[idx]
          const low = needsConfirmation(item)
          return (
            <li
              key={item.key}
              data-testid="meal-item"
              className="space-y-2 rounded-lg border border-[var(--border)] p-3"
            >
              <div className="flex items-center gap-2">
                <input
                  aria-label={t('nutrition.log.itemName', { n: idx + 1 })}
                  value={item.label ?? item.name}
                  onChange={(e) => patch(item.key, { name: e.target.value, label: undefined, fresh: true, matched: false })}
                  maxLength={80}
                  className="h-10 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-sm"
                />
                <input
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={5000}
                  aria-label={t('nutrition.log.itemGrams', { n: idx + 1 })}
                  value={Number.isFinite(item.grams) ? item.grams : ''}
                  onChange={(e) => patch(item.key, { grams: Number(e.target.value), confirmed: true })}
                  className="h-10 w-20 shrink-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-right text-sm"
                />
                <span className="text-xs text-[var(--muted-foreground)]">{g}</span>
                <button
                  type="button"
                  aria-label={t('nutrition.log.remove', { name: item.label || item.name || String(idx + 1) })}
                  onClick={() => onChange(items.filter((i) => i.key !== item.key))}
                  className="flex size-10 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span aria-hidden>✕</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {low && (
                  <>
                    <span
                      data-testid="low-confidence"
                      className="rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-700 dark:text-amber-400"
                    >
                      {t('nutrition.log.lowConfidence')}
                    </span>
                    <button
                      type="button"
                      onClick={() => patch(item.key, { confirmed: true })}
                      className="min-h-8 rounded-md border border-[var(--border)] px-2 font-medium text-[var(--primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                    >
                      {t('nutrition.log.confirmPortion')}
                    </button>
                  </>
                )}
                {m ? (
                  <span className="text-[var(--muted-foreground)]">
                    {Math.round(m.kcal)} {t('nutrition.unit.kcal')} · {t('nutrition.macro.letter.protein')}{' '}
                    {Math.round(m.protein_g)} · {t('nutrition.macro.letter.carbs')} {Math.round(m.carbs_g)} ·{' '}
                    {t('nutrition.macro.letter.fat')} {Math.round(m.fat_g)}
                  </span>
                ) : item.fresh ? (
                  <span className="text-[var(--muted-foreground)]">{t('nutrition.log.pending')}</span>
                ) : (
                  <span data-testid="unknown-food" className="text-[var(--destructive)]">
                    {t('nutrition.log.unknown')}
                  </span>
                )}
              </div>
            </li>
          )
        })}
      </ul>

      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...items, newDraftItem()])}>
        {t('nutrition.log.addItem')}
      </Button>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="space-y-1 text-xs font-medium text-[var(--muted-foreground)]">
          {t('nutrition.log.mealType')}
          <select
            value={mealType ?? ''}
            onChange={(e) => onMealType((e.target.value || null) as MealType | null)}
            className="block h-10 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-sm text-[var(--foreground)]"
          >
            <option value="">{t('nutrition.log.mealType.none')}</option>
            {MEAL_TYPES.map((m) => (
              <option key={m} value={m}>
                {t(`nutrition.log.mealType.${m}` as DictKey)}
              </option>
            ))}
          </select>
        </label>
        <p className="text-sm text-[var(--foreground)]" data-testid="meal-total">
          <span className="text-xs text-[var(--muted-foreground)]">{t('nutrition.log.total')}: </span>
          <strong>
            {Math.round(total.kcal)} {t('nutrition.unit.kcal')}
          </strong>{' '}
          <span className="text-xs text-[var(--muted-foreground)]">
            {t('nutrition.macro.letter.protein')} {Math.round(total.protein_g)} · {t('nutrition.macro.letter.carbs')}{' '}
            {Math.round(total.carbs_g)} · {t('nutrition.macro.letter.fat')} {Math.round(total.fat_g)}
            {anyPending ? ' +' : ''}
          </span>
        </p>
      </div>

      {blocked && (
        <p className="text-xs text-amber-700 dark:text-amber-400" role="status">
          {t('nutrition.log.needConfirm')}
        </p>
      )}

      <div className="flex gap-2">
        <Button type="button" className="min-h-11 flex-1" disabled={saving || blocked || !valid} onClick={onConfirm}>
          {saving ? t('nutrition.log.saving') : t('nutrition.log.confirm')}
        </Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={saving} onClick={onCancel}>
          {t('nutrition.log.cancel')}
        </Button>
      </div>
    </section>
  )
}
