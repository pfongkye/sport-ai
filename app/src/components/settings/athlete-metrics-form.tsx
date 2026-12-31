'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { AthleteDialog } from '@/components/athlete/athlete-dialog'
import { ValueSourceLabel } from '@/components/athlete/value-source-label'
import { http } from '@/lib/http'
import { useLocale, useT } from '@/lib/i18n/client'
import { formatDate } from '@/lib/utils'
import { METRIC_BOUNDS, type MetricName } from '@/lib/athlete/validate'
import type { CurrentMetricValue } from '@/lib/athlete/metrics'
import type { ObservedMaxHr } from '@/lib/athlete/observed-hr'
import type { AthleteMetric, AthleteMetricSource } from '@/types/database'

const inputClass =
  'min-h-11 w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50'

const METRIC_LIST: readonly { metric: AthleteMetric; unit: string; needsConsent: boolean; hrSource: boolean }[] = [
  { metric: 'weight_kg', unit: 'kg', needsConsent: false, hrSource: false },
  { metric: 'resting_hr', unit: 'bpm', needsConsent: true, hrSource: true },
  { metric: 'max_hr', unit: 'bpm', needsConsent: true, hrSource: true },
  { metric: 'body_fat_pct', unit: '%', needsConsent: true, hrSource: false },
]

type Message = { text: string; error: boolean }
type Pending = {
  metric: AthleteMetric
  value: number
  source: AthleteMetricSource
  deviation: number
  reference: number | null
}

/** Accepts "62,5" and "62.5". Returns null for anything that is not a plain number. */
function parseNumber(text: string): number | null {
  const s = text.trim().replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  return Number(s)
}

/**
 * Weight, resting HR, max HR and body fat: current value with its source and date, an input to change it,
 * the observed max HR suggestion, the out-of-bounds message and the deviation dialog (Req 2.3 to 2.6, 7.1).
 * Saves through POST /api/athlete/metrics; the server applies the bounds, the consent and the 10% rule.
 */
export function AthleteMetricsForm({
  metrics,
  observedMaxHr,
  healthConsent,
}: {
  metrics: Record<AthleteMetric, CurrentMetricValue | null>
  observedMaxHr: ObservedMaxHr | null
  healthConsent: boolean
}) {
  const t = useT()
  const locale = useLocale()
  const router = useRouter()
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
  const [drafts, setDrafts] = useState<Partial<Record<AthleteMetric, string>>>({})
  const [sources, setSources] = useState<Partial<Record<AthleteMetric, AthleteMetricSource>>>({})
  const [messages, setMessages] = useState<Partial<Record<AthleteMetric, Message>>>({})
  const [busy, setBusy] = useState<AthleteMetric | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)

  function say(metric: AthleteMetric, text: string, error: boolean) {
    setMessages((m) => ({ ...m, [metric]: { text, error } }))
  }

  async function submit(
    metric: AthleteMetric,
    value: number,
    source: AthleteMetricSource,
    confirmedDeviation: boolean
  ) {
    setBusy(metric)
    setMessages((m) => ({ ...m, [metric]: undefined }))
    try {
      const res = await http('/api/athlete/metrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metric, value, source, ...(confirmedDeviation ? { confirmedDeviation: true } : {}) }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        bounds?: { min: number; max: number }
        deviation?: number
        reference?: number | null
        profileSync?: string
      }
      if (res.status === 409 && typeof body.deviation === 'number') {
        setPending({ metric, value, source, deviation: body.deviation, reference: body.reference ?? null })
        return
      }
      setPending(null)
      if (!res.ok) {
        const unit = METRIC_LIST.find((m) => m.metric === metric)?.unit ?? ''
        const range = body.bounds
          ? ` ${t('athleteSettings.metrics.range', { min: nf.format(body.bounds.min), max: nf.format(body.bounds.max), unit })}`
          : ''
        say(metric, `${body.error ?? t('athleteSettings.metrics.error')}${range}`, true)
        return
      }
      setDrafts((d) => ({ ...d, [metric]: '' }))
      if (body.profileSync === 'failed') say(metric, t('athleteSettings.metrics.syncFailed'), true)
      else say(metric, t('athleteSettings.metrics.saved'), false)
      router.refresh()
    } catch {
      setPending(null)
      say(metric, t('athleteSettings.metrics.error'), true)
    } finally {
      setBusy(null)
    }
  }

  function onSave(metric: AthleteMetric, hrSource: boolean) {
    const value = parseNumber(drafts[metric] ?? '')
    if (value === null) {
      say(metric, t('athleteSettings.metrics.invalidNumber'), true)
      return
    }
    const source: AthleteMetricSource = hrSource ? (sources[metric] ?? 'athlete_entered') : 'athlete_entered'
    void submit(metric, value, source, false)
  }

  const pendingUnit = pending ? (METRIC_LIST.find((m) => m.metric === pending.metric)?.unit ?? '') : ''
  const pendingCurrent = pending ? metrics[pending.metric] : null

  return (
    <Card data-testid="athlete-metrics">
      <CardContent className="space-y-5 p-4">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">{t('athleteSettings.metrics.title')}</h3>
        <ul className="space-y-5">
          {METRIC_LIST.map(({ metric, unit, needsConsent, hrSource }) => {
            const current = metrics[metric]
            const locked = needsConsent && !healthConsent
            const msg = messages[metric]
            const id = `athlete-${metric}`
            const bounds = METRIC_BOUNDS[metric as MetricName]
            return (
              <li key={metric} className="min-w-0 space-y-2" data-testid={`metric-${metric}`}>
                <h4 className="text-sm font-medium text-[var(--foreground)]">
                  {t(`athleteSettings.metrics.${metric}`)}
                </h4>
                <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm" data-testid={`current-${metric}`}>
                  {current ? (
                    <>
                      <span className="font-medium">
                        {t('athleteSettings.metrics.current', { value: nf.format(current.value), unit })}
                      </span>
                      <ValueSourceLabel
                        locale={locale}
                        value={
                          current.kind === 'estimate'
                            ? { kind: 'estimate', formula: current.formula, formulaId: current.formulaId }
                            : { kind: 'athlete_entered', source: current.source, date: current.date }
                        }
                      />
                    </>
                  ) : (
                    <span className="text-[var(--muted-foreground)]">{t('athleteSettings.metrics.unknown')}</span>
                  )}
                </p>

                {metric === 'max_hr' && observedMaxHr && (
                  <div
                    className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--muted)] p-3"
                    data-testid="observed-max-hr"
                  >
                    <p className="text-xs text-[var(--foreground)]">
                      {t('athleteSettings.metrics.observedText', {
                        bpm: observedMaxHr.bpm,
                        date: formatDate(observedMaxHr.observedAt, 'short', 'UTC', locale),
                      })}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={locked || busy !== null}
                      onClick={() => void submit('max_hr', observedMaxHr.bpm, 'activity_observed', false)}
                    >
                      {t('athleteSettings.metrics.observedUse')}
                    </Button>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor={id} className="text-xs font-medium text-[var(--muted-foreground)]">
                    {t('athleteSettings.metrics.newValue', { unit })}
                  </label>
                  <input
                    id={id}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    className={inputClass}
                    disabled={locked}
                    aria-describedby={locked ? `${id}-locked` : undefined}
                    value={drafts[metric] ?? ''}
                    placeholder={`${bounds.min}–${bounds.max}`}
                    onChange={(e) => setDrafts((d) => ({ ...d, [metric]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        if (!locked && busy === null) onSave(metric, hrSource)
                      }
                    }}
                  />
                </div>
                {hrSource && (
                  <div className="space-y-1.5">
                    <label htmlFor={`${id}-source`} className="text-xs font-medium text-[var(--muted-foreground)]">
                      {t('athleteSettings.metrics.sourceLabel')}
                    </label>
                    <select
                      id={`${id}-source`}
                      className={inputClass}
                      disabled={locked}
                      value={sources[metric] ?? 'athlete_entered'}
                      onChange={(e) => setSources((s) => ({ ...s, [metric]: e.target.value as AthleteMetricSource }))}
                    >
                      <option value="athlete_entered">{t('athleteSettings.metrics.sourceEntered')}</option>
                      <option value="medical_test">{t('athleteSettings.metrics.sourceMedical')}</option>
                    </select>
                  </div>
                )}
                {locked && (
                  <p id={`${id}-locked`} className="text-xs text-[var(--muted-foreground)]">
                    {t('athleteSettings.metrics.needsConsent')}
                  </p>
                )}
                <Button
                  type="button"
                  className="min-h-11"
                  disabled={locked || busy !== null}
                  onClick={() => onSave(metric, hrSource)}
                >
                  {t('athleteSettings.metrics.save')}
                  <span className="sr-only"> — {t(`athleteSettings.metrics.${metric}`)}</span>
                </Button>
                {msg && msg.text && (
                  <p
                    role={msg.error ? 'alert' : 'status'}
                    className={`text-xs ${msg.error ? 'text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}`}
                    data-testid={`message-${metric}`}
                  >
                    {msg.text}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      </CardContent>

      {pending && (
        <AthleteDialog
          testId="deviation-dialog"
          title={t('athleteSettings.deviation.title')}
          onClose={() => setPending(null)}
        >
          <p className="text-sm font-medium">{t(`athleteSettings.metrics.${pending.metric}`)}</p>
          <ul className="space-y-1 text-sm">
            {pending.reference !== null && (
              <li>
                {t(
                  pendingCurrent?.kind === 'estimate'
                    ? 'athleteSettings.deviation.estimate'
                    : 'athleteSettings.deviation.previous',
                  { value: nf.format(pending.reference), unit: pendingUnit }
                )}
              </li>
            )}
            <li>{t('athleteSettings.deviation.new', { value: nf.format(pending.value), unit: pendingUnit })}</li>
            <li>
              {t('athleteSettings.deviation.change', {
                percent: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(pending.deviation * 100),
              })}
            </li>
          </ul>
          <p className="text-sm text-[var(--muted-foreground)]">{t('athleteSettings.deviation.check')}</p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              data-autofocus
              onClick={() => setPending(null)}
            >
              {t('athleteSettings.deviation.edit')}
            </Button>
            <Button
              type="button"
              className="min-h-11"
              disabled={busy !== null}
              onClick={() => void submit(pending.metric, pending.value, pending.source, true)}
            >
              {t('athleteSettings.deviation.confirm')}
            </Button>
          </div>
        </AthleteDialog>
      )}
    </Card>
  )
}
