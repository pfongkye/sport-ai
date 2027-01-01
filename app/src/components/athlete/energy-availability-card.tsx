import type {
  EnergyAvailabilityResult,
  QualityNote,
} from '@/lib/athlete/energy-availability-service'
import { makeT } from '@/lib/i18n/translate'
import { intlLocale, type Locale } from '@/lib/i18n/locales'
import { cn, formatDate } from '@/lib/utils'
import { showsClinicianLine } from '@/lib/athlete/ea-position'
import { RecommendationNote } from './recommendation-note'
import { ValueSourceLabel } from './value-source-label'

const QUALITY_COUNT: Record<
  QualityNote,
  (r: Extract<EnergyAvailabilityResult, { status: 'ok' }>) => number | null
> = {
  days_without_food_logs: (r) => r.quality.daysWithoutFoodLogs.length,
  logs_without_kcal: (r) => r.quality.logsWithoutKcal,
  activities_without_energy: (r) => r.quality.activitiesWithoutEnergy,
  device_calories_assumed_gross: (r) => r.quality.deviceBasis.assumed_gross,
  device_calories_uncertain: (r) => r.quality.deviceBasis.uncertain,
}

/**
 * Energy availability (Req 3.4): the value, the two reference points, the continuum statement and
 * the data-quality notes. Hidden (renders nothing) when the result is `unavailable`: missing body
 * fat, weight or food logs, or no health_data consent. No pass or fail wording. The value is a
 * range when Strava calories make the exercise energy uncertain. A position sentence says where
 * the value or range sits against 45 and 30. The sentence about a clinician or dietitian appears
 * when the shown value, or the lower end of the shown range, is below the 30 reference point.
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
  const { average, referencePoints, quality, inputs, window, availability, deviceCalories } = result
  const r1 = (n: number) => Math.round(n * 10) / 10
  // A range is shown when the two ends differ at the precision shown.
  const isRange = r1(availability.low) !== r1(availability.high)
  const range = (low: number, high: number) =>
    t('energyAvailability.rangeShort', { low: fmt(low), high: fmt(high) })
  const refs = { balance: referencePoints.energyBalance, low: referencePoints.impairedFunctionBelow }
  const hasStrava = quality.deviceBasis.uncertain > 0
  const unclear = deviceCalories.inconclusive + deviceCalories.notClassifiable
  // 'unclear' has two causes: too few activities told apart, or no majority among them.
  const summaryKey =
    deviceCalories.summary === 'unclear' &&
    deviceCalories.looksTotal + deviceCalories.looksActive < deviceCalories.minClassified
      ? 'not_enough'
      : deviceCalories.summary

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
        {isRange
          ? t('energyAvailability.valueRange', { low: fmt(availability.low), high: fmt(availability.high) })
          : t('energyAvailability.value', { value: fmt(availability.low) })}
      </p>
      <p className="text-sm" data-testid="energy-availability-position" data-position={result.position}>
        {t(`energyAvailability.position.${result.position}`, refs)}{' '}
        <span className="text-xs text-[var(--muted-foreground)]">{t('energyAvailability.positionNote')}</span>
      </p>
      {hasStrava ? (
        <p className="text-sm" data-testid="energy-availability-range-note">
          {t('energyAvailability.rangeNote')}
        </p>
      ) : null}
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
      {showsClinicianLine(availability) ? (
        <p className="text-sm" data-testid="energy-availability-clinician">
          {t(isRange ? 'energyAvailability.clinicianRange' : 'energyAvailability.clinician', {
            low: referencePoints.impairedFunctionBelow,
          })}
        </p>
      ) : null}
      <p className="text-xs text-[var(--muted-foreground)]">
        {t('energyAvailability.inputs', {
          intake: fmt(average.inputs.intakeKcal),
          exercise:
            r1(result.exerciseKcal.low) !== r1(result.exerciseKcal.high)
              ? range(result.exerciseKcal.low, result.exerciseKcal.high)
              : fmt(result.exerciseKcal.low),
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
                {d.availability === null
                  ? t('energyAvailability.dayNoFood', { date: day(d.date) })
                  : t('energyAvailability.dayValue', {
                      date: day(d.date),
                      value:
                        r1(d.availability.low) !== r1(d.availability.high)
                          ? range(d.availability.low, d.availability.high)
                          : fmt(d.availability.low),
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
      {hasStrava ? (
        <p className="text-sm" data-testid="energy-availability-derivation">
          {t('energyAvailability.derivation', {
            days: deviceCalories.historyDays,
            total: deviceCalories.looksTotal,
            active: deviceCalories.looksActive,
            unclear,
          })}{' '}
          <span className="text-xs text-[var(--muted-foreground)]">
            {t(`energyAvailability.derivationSummary.${summaryKey}`, {
              min: deviceCalories.minClassified,
            })}
          </span>
        </p>
      ) : null}
      <p className="text-xs text-[var(--muted-foreground)]">
        {t('energyAvailability.underReport')}
      </p>
      {hasStrava ? (
        <details
          className="rounded-lg border border-[var(--border)] px-3 py-1"
          data-testid="energy-availability-source"
        >
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-[var(--primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]">
            {t('energyAvailability.how.title')}
          </summary>
          <div className="space-y-2 pb-3 text-xs text-[var(--muted-foreground)]">
            <p>{t('energyAvailability.how.method', { tolerance: Math.round(deviceCalories.tolerance * 100) })}</p>
            <p>
              {t('energyAvailability.how.summaryRule', {
                min: deviceCalories.minClassified,
                share: Math.round(deviceCalories.majorityShare * 100),
                days: deviceCalories.historyDays,
              })}
            </p>
            <p>{t('energyAvailability.how.limits')}</p>
            <p className="break-words">{t('energyAvailability.how.source')}</p>
          </div>
        </details>
      ) : null}
      {showNote ? <RecommendationNote locale={locale} /> : null}
    </section>
  )
}
