'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { http } from '@/lib/http'
import { useLocale, useT } from '@/lib/i18n/client'
import { friendlyApiError, friendlyNetworkError } from '@/lib/i18n/friendly-error'
import { SPORT_EMOJI, formatDistance, formatDuration } from '@/lib/utils'

/** An error whose message is already user-safe and translated. Anything else is shown as a network error. */
class ShownError extends Error {}

interface Item {
  id: string
  name: string
  sportType: string
  startedAt: string
  distanceM: number
  durationS: number
  alreadyImported: boolean
  /** False when the provider has no file for it: it cannot be imported. */
  fileUrl?: string
}

/**
 * Recent activities of a connector with checkboxes, and an import button for the selected ones.
 * Already imported activities are shown disabled; the server skips duplicates anyway.
 * Rendered only while the connector is connected.
 */
export function ConnectorImportPanel({ provider, name }: { provider: string; name: string }) {
  const t = useT()
  const locale = useLocale()
  const [items, setItems] = useState<Item[] | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)

  const fetchItems = useCallback(async () => {
    const res = await http(`/api/integrations/${provider}/activities?limit=30`)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new ShownError(friendlyApiError(locale, res.status, body.error, 'connectors.loadFailed'))
    return (body.activities ?? []) as Item[]
  }, [provider, locale])

  const apply = useCallback((list: Item[]) => {
    setItems(list)
    setSelected(new Set(list.filter((a) => !a.alreadyImported && a.fileUrl).map((a) => a.id)))
  }, [])

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      apply(await fetchItems())
    } catch (e) {
      setError(e instanceof ShownError ? e.message : friendlyNetworkError(locale))
    } finally {
      setLoading(false)
    }
  }, [fetchItems, apply, locale])

  // Initial load: state is set in the async continuation, never synchronously in the effect body.
  useEffect(() => {
    let active = true
    fetchItems()
      .then((list) => active && apply(list))
      .catch((e) => active && setError(e instanceof ShownError ? e.message : friendlyNetworkError(locale)))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [fetchItems, apply, locale])

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function doImport() {
    const ids = [...selected]
    if (!ids.length) return
    setImporting(true)
    setError(null)
    setResult(null)
    try {
      const res = await http(`/api/integrations/${provider}/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activityIds: ids }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new ShownError(friendlyApiError(locale, res.status, body.error, 'connectors.importFailed'))
      setResult(
        t('connectors.importResult', { imported: body.imported, skipped: body.skipped }) +
          (body.failed ? t('connectors.importFailedCount', { n: body.failed }) : '') +
          (body.rateLimited ? t('connectors.importRateLimited', { name }) : '.')
      )
      await reload()
    } catch (e) {
      setError(e instanceof ShownError ? e.message : friendlyNetworkError(locale))
    } finally {
      setImporting(false)
    }
  }

  const newCount = items?.filter((a) => !a.alreadyImported && a.fileUrl).length ?? 0

  return (
    <div className="space-y-3" data-testid={`connector-import-${provider}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-[var(--muted-foreground)]">
          {loading
            ? t('connectors.loading', { name })
            : items
              ? t('connectors.counts', { total: items.length, fresh: newCount })
              : ''}
        </p>
        <Button variant="outline" size="sm" onClick={reload} disabled={loading || importing}>
          {t('connectors.refresh')}
        </Button>
      </div>

      {error && (
        <div role="alert" className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-md px-3 py-2">
          {error}
        </div>
      )}
      {result && (
        <div role="status" className="text-sm text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 rounded-md px-3 py-2">
          {result}
        </div>
      )}

      {items && items.length > 0 && (
        <ul className="divide-y divide-[var(--border)] rounded-md border border-[var(--border)] max-h-80 overflow-y-auto">
          {items.map((a) => {
            const disabled = a.alreadyImported || !a.fileUrl
            return (
              <li key={a.id}>
                <label
                  className={
                    'flex items-center gap-3 px-3 py-2.5 text-sm ' +
                    (disabled ? 'opacity-55 cursor-default' : 'cursor-pointer hover:bg-[var(--muted)]/40')
                  }
                >
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-[var(--primary)]"
                    checked={a.alreadyImported || selected.has(a.id)}
                    disabled={disabled || importing}
                    onChange={() => toggle(a.id)}
                    aria-label={t('connectors.selectAria', { name: a.name })}
                  />
                  <span className="text-lg shrink-0" aria-hidden>
                    {SPORT_EMOJI[a.sportType.toLowerCase()] ?? '🏅'}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block truncate font-medium">{a.name}</span>
                    <span className="block text-xs text-[var(--muted-foreground)]">
                      {a.startedAt.slice(0, 10)}
                      {a.distanceM ? ` · ${formatDistance(a.distanceM, 'metric', locale)}` : ''}
                      {a.durationS ? ` · ${formatDuration(a.durationS)}` : ''}
                    </span>
                  </span>
                  {a.alreadyImported ? (
                    <span className="shrink-0 text-xs text-[var(--muted-foreground)]">{t('connectors.imported')}</span>
                  ) : !a.fileUrl ? (
                    <span className="shrink-0 text-xs text-[var(--muted-foreground)]">{t('connectors.noFile')}</span>
                  ) : null}
                </label>
              </li>
            )
          })}
        </ul>
      )}

      {items && items.length === 0 && !loading && (
        <p className="text-sm text-[var(--muted-foreground)]">{t('connectors.none', { name })}</p>
      )}

      <Button onClick={doImport} disabled={importing || loading || selected.size === 0}>
        {importing
          ? t('connectors.importing')
          : selected.size
            ? t('connectors.importN', { n: selected.size })
            : t('connectors.import')}
      </Button>
    </div>
  )
}
