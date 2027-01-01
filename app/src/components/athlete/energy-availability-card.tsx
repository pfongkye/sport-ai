import type {
  EnergyAvailabilityResult,
  QualityNote,
} from '@/lib/athlete/energy-availability-service'
import { makeT } from '@/lib/i18n/translate'
import { intlLocale, type Locale } from '@/lib/i18n/locales'
import { cn, formatDate } from '@/lib/utils'
import { RecommendationNote } from './recommendation-note'
import { ValueSourceLabel } from './value-source-label'

const QUALITY_COUNT: Record<
  QualityNote,
  (r: Extract<EnergyAvailabilityResult, { status: 'ok' }>) => number | null
> = {
  days_without_food_logs: (r) => r.quality.daysWithoutFoodLogs.length,
  logs_without_kcal: (r) => r.quality.logsWithoutKcal,
  activities_without_energy: (r) => r.quality.activitiesWithoutEnergy,
  device_calories_assumed_gross: () => null,
}

/**
 * Energy availability (Req 3.4): the value, the two reference points, the continuum statement and
 * the data-quality notes. Hidden (renders nothing) when the result is `unavailable`: missing body
 * fat, weight or food logs, or no health_data consent. No pass or fail wording: the sentence about
 * a clinician or dietitian appears when the shown value is below the 30 reference point.
 * Presentational: a page passes the result of `loadEnergyAvailability` (or of
 * `GET /api/athlete/energy-availability`). The nutrition page mounts it.
 */
export function EnergyAvailabilityCard({
  result,
  locale,
  className,
  showNote = true,
}: {
  result: EnergyAvailabilityResult
  locale: Locale
  className?: string
  /** False when the page shows one RecommendationNote below this card and other computed blocks. */
  showNote?: boolean
}) {
  if (result.status !== 'ok') return null
  const t = makeT(locale)
  const nf = new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 1 })
  const fmt = (n: number) => nf.format(Math.round(n * 10) / 10)
  const day = (d: string) => formatDate(d, 'short', 'UTC', locale)
  const { average, referencePoints, quality, inputs, window } = result
  const shown = Math.round(average.kcalPerKgFfm * 10) / 10

  return (
    <section
      aria-labelledby="energy-availability-title"
      data-testid="energy-availability-card"
      className={cn('space-y-2 rounded-lg border border-[var(--border)] p-4', className)}
    >
      <h3 id="energy-availability-title" className="text-sm font-medium">
        {t('energyAvailability.title')}
      </h3>
      <p className="text-2xl font-semibold" data-testid="energy-availability-value">
        {t('energyAvailability.value', { value: fmt(average.kcalPerKgFfm) })}
      </p>
      <ValueSourceLabel value={average} locale={locale} />
      <p className="text-xs text-[var(--muted-foreground)]">
        {result.daysUsed === 1
          ? t('energyAvailability.windowOne', {
              date: day(result.perDay.find((d) => d.hasFoodLog)?.date ?? window.endDate),
            })
          : t('energyAvailability.windowMany', {
              used: result.daysUsed,
              start: day(window.startDate),
              end: day(window.endDate),
            })}
      </p>
      <p className="text-sm">
        {t('energyAvailability.referencePoints', {
          balance: referencePoints.energyBalance,
          low: referencePoints.impairedFunctionBelow,
        })}
      </p>
      <p className="text-sm">{t('energyAvailability.continuum')}</p>
      {shown < referencePoints.impairedFunctionBelow ? (
        <p className="text-sm" data-testid="energy-availability-clinician">
          {t('energyAvailability.clinician', { low: referencePoints.impairedFunctionBelow })}
        </p>
      ) : null}
      <p className="text-xs text-[var(--muted-foreground)]">
        {t('energyAvailability.inputs', {
          intake: fmt(average.inputs.intakeKcal),
          exercise: fmt(average.inputs.exerciseKcal),
          weight: fmt(inputs.weightKg.value),
          bodyFat: fmt(inputs.bodyFatPct.value),
        })}
      </p>
      {result.perDay.length > 1 ? (
        <div>
          <h4 className="text-xs font-medium">{t('energyAvailability.perDay')}</h4>
          <ul className="text-xs text-[var(--muted-foreground)]">
            {result.perDay.map((d) => (
              <li key={d.date}>
                {d.kcalPerKgFfm === null
                  ? t('energyAvailability.dayNoFood', { date: day(d.date) })
                  : t('energyAvailability.dayValue', {
                      date: day(d.date),
                      value: fmt(d.kcalPerKgFfm),
                    })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {quality.notes.length > 0 ? (
        <ul className="text-xs text-[var(--muted-foreground)]">
          {quality.notes.map((note) => {
            const count = QUALITY_COUNT[note](result)
            return (
              <li key={note}>
                {t(`energyAvailability.note.${note}`, count === null ? undefined : { count })}
              </li>
            )
          })}
        </ul>
      ) : null}
      <p className="text-xs text-[var(--muted-foreground)]">
        {t('energyAvailability.underReport')}
      </p>
      {showNote ? <RecommendationNote locale={locale} /> : null}
    </section>
  )
}
