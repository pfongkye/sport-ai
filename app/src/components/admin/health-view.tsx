import { Card, CardContent } from '@/components/ui/card'
import { makeT } from '@/lib/i18n/translate'
import type { Locale } from '@/lib/i18n/locales'
import { RUN_STATUSES, type Loaded, type StravaHealth, type WeeklyHealth } from '@/lib/admin/health'

type Weekly = Loaded<WeeklyHealth & { emails: Record<string, string> }>

function age(ms: number, t: ReturnType<typeof makeT>): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 120) return t('admin.health.minutes', { count: minutes })
  const hours = Math.round(minutes / 60)
  if (hours < 48) return t('admin.health.hours', { count: hours })
  return t('admin.health.days', { count: Math.round(hours / 24) })
}

function Stat({ label, value, testId }: { label: string; value: number; testId: string }) {
  return (
    <div className="rounded-md border border-[var(--border)] px-3 py-2" data-testid={testId}>
      <p className="text-lg font-semibold text-[var(--foreground)]">{value}</p>
      <p className="text-xs text-[var(--muted-foreground)]">{label}</p>
    </div>
  )
}

/** Read-only health of the weekly recommendation runs and the Strava webhook. Server component, no state. */
export function HealthView({ weekly, strava, locale }: { weekly: Weekly; strava: Loaded<StravaHealth>; locale: Locale }) {
  const t = makeT(locale)
  const date = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <Card>
      <CardContent className="p-4 space-y-6" data-testid="admin-health">
        <p className="text-xs text-[var(--muted-foreground)]">{t('admin.health.help')}</p>

        <div className="space-y-3" data-testid="admin-health-weekly">
          <h3 className="text-sm font-medium text-[var(--foreground)]">{t('admin.health.weekly')}</h3>
          {!weekly.ok ? (
            <p className="text-xs text-[var(--muted-foreground)]">{t('admin.health.unavailable')}</p>
          ) : weekly.data.total === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)]">{t('admin.health.weeklyEmpty')}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {RUN_STATUSES.map((s) => (
                  <Stat key={s} testId={`admin-health-run-${s}`} label={t(`admin.health.status.${s}`)} value={weekly.data.counts[s]} />
                ))}
              </div>
              {weekly.data.lastUpdateAt && (
                <p className="text-xs text-[var(--muted-foreground)]">{t('admin.health.lastRun', { date: date(weekly.data.lastUpdateAt) })}</p>
              )}
              <h4 className="text-xs font-medium text-[var(--foreground)]">{t('admin.health.problems')}</h4>
              {weekly.data.problems.length === 0 ? (
                <p className="text-xs text-[var(--muted-foreground)]">{t('admin.health.noProblems')}</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {weekly.data.problems.map((p, i) => (
                    <li key={`${p.userId}-${p.weekStart}-${i}`} data-testid="admin-health-problem" className="py-2 space-y-0.5">
                      <p className="text-sm text-[var(--foreground)] break-all">{weekly.data.emails[p.userId] ?? p.userId}</p>
                      <p className="text-xs text-[var(--muted-foreground)]">
                        {t(`admin.health.status.${p.status}`)} · {t('admin.health.attempts', { count: p.attempts })} · {date(p.at)}
                      </p>
                      {p.error && <p className="text-xs text-[var(--destructive)] break-words">{p.error}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        <div className="space-y-3" data-testid="admin-health-strava">
          <h3 className="text-sm font-medium text-[var(--foreground)]">{t('admin.health.strava')}</h3>
          {!strava.ok ? (
            <p className="text-xs text-[var(--muted-foreground)]">{t('admin.health.unavailable')}</p>
          ) : strava.data.total === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)]">{t('admin.health.stravaEmpty')}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat testId="admin-health-strava-total" label={t('admin.health.received')} value={strava.data.total} />
                <Stat testId="admin-health-strava-processed" label={t('admin.health.processed')} value={strava.data.processed} />
                <Stat testId="admin-health-strava-pending" label={t('admin.health.pending')} value={strava.data.pending} />
                <Stat testId="admin-health-strava-errors" label={t('admin.health.withErrors')} value={strava.data.withErrors} />
              </div>
              {strava.data.oldestPendingMs !== null && (
                <p className="text-xs text-[var(--muted-foreground)]">{t('admin.health.oldestPending', { age: age(strava.data.oldestPendingMs, t) })}</p>
              )}
              <h4 className="text-xs font-medium text-[var(--foreground)]">{t('admin.health.eventErrors')}</h4>
              {strava.data.errors.length === 0 ? (
                <p className="text-xs text-[var(--muted-foreground)]">{t('admin.health.noEventErrors')}</p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {strava.data.errors.map((e) => (
                    <li key={e.id} data-testid="admin-health-event-error" className="py-2 space-y-0.5">
                      <p className="text-xs text-[var(--muted-foreground)]">
                        {e.kind} · {t('admin.health.attempts', { count: e.attempts })} · {date(e.at)}
                      </p>
                      <p className="text-xs text-[var(--destructive)] break-words">{e.error}</p>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
