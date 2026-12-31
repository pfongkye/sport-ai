import { hrZones } from '@/lib/athlete/formulas'
import { makeT } from '@/lib/i18n/translate'
import type { Locale } from '@/lib/i18n/locales'
import { RecommendationNote } from './recommendation-note'

/**
 * HR zones as an estimate (Req 2.7, 9.1): Karvonen when a resting HR is known, else % of max HR.
 * Names the method and its inputs, marks the zone split as a convention, and ends with the
 * recommendation note. Server component, no hooks.
 */
export function HrZonesTable({
  maxHr,
  restingHr,
  locale,
}: {
  maxHr: number | null
  restingHr: number | null
  locale: Locale
}) {
  const t = makeT(locale)
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const est = hrZones(maxHr, restingHr)
  return (
    <section className="space-y-2" aria-labelledby="athlete-zones-title" data-testid="hr-zones">
      <h3 id="athlete-zones-title" className="text-sm font-semibold text-[var(--foreground)]">
        {t('athleteSettings.zones.title')}
      </h3>
      {est ? (
        <>
          <p className="text-xs text-[var(--muted-foreground)]">
            {est.method === 'karvonen'
              ? t('athleteSettings.zones.karvonen', {
                  max: nf.format(est.inputs.maxHr),
                  rest: nf.format(est.inputs.restingHr ?? 0),
                })
              : t('athleteSettings.zones.percent', { max: nf.format(est.inputs.maxHr) })}
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-[var(--muted-foreground)]">
                <th scope="col" className="py-1 pr-2 font-medium">
                  {t('athleteSettings.zones.zoneHeader')}
                </th>
                <th scope="col" className="py-1 font-medium">
                  {t('athleteSettings.zones.rangeHeader')}
                </th>
              </tr>
            </thead>
            <tbody>
              {est.zones.map((z) => (
                <tr key={z.zone} className="border-t border-[var(--border)]">
                  <th scope="row" className="py-1.5 pr-2 text-left font-medium">
                    {t('athleteSettings.zones.zone', { n: z.zone })}
                  </th>
                  <td className="py-1.5">
                    {t('athleteSettings.zones.unit', { from: z.minBpm, to: z.maxBpm })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-[var(--muted-foreground)]">{t('athleteSettings.zones.convention')}</p>
        </>
      ) : (
        <p className="text-sm text-[var(--muted-foreground)]">{t('athleteSettings.zones.empty')}</p>
      )}
      <RecommendationNote locale={locale} />
    </section>
  )
}
