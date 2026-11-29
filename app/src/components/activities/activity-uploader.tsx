'use client'

import { useCallback, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { cn } from '@/lib/utils'
import { http } from '@/lib/http'
import { Button } from '@/components/ui/button'
import { useLocale, useT } from '@/lib/i18n/client'
import { friendlyApiError, friendlyNetworkError, isTranslatedApiMessage } from '@/lib/i18n/friendly-error'
import type { TFunction } from '@/lib/i18n/translate'

type FileStatus = 'pending' | 'uploading' | 'created' | 'duplicate' | 'error'

interface FileItem {
  name: string
  /** In-memory snapshot taken at selection time (see snapshotFile). */
  blob?: Blob
  size: number
  status: FileStatus
  message?: string
  activityId?: string
}

const ACCEPT = '.fit,.gpx,.tcx'

/**
 * Read the picked File fully into memory immediately.
 *
 * On mobile (esp. Android Chrome), a File selected from Downloads/Drive/Recent
 * can have its underlying OS handle revoked before the later `fetch` reads its
 * body — which surfaces as "Failed to fetch" with no request sent. Snapshotting
 * to an in-memory Blob at selection time makes the upload independent of the OS
 * file handle. Failure to read is caught and surfaced per-file.
 */
async function snapshotFile(file: File): Promise<Blob> {
  const buf = await file.arrayBuffer()
  return new Blob([buf], { type: file.type || 'application/octet-stream' })
}

export function ActivityUploader({ onDone }: { onDone?: () => void }) {
  const router = useRouter()
  const t = useT()
  const locale = useLocale()
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [items, setItems] = useState<FileItem[]>([])
  const [busy, setBusy] = useState(false)

  const addFiles = useCallback((fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => /\.(fit|gpx|tcx)$/i.test(f.name))

    // Add rows immediately as "pending" (no blob yet), then snapshot each into
    // memory. Reading now — while the OS file handle is still valid — avoids the
    // mobile "Failed to fetch" that happens when a revoked handle is read later.
    incoming.forEach((file) => {
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`
      setItems((prev) => [
        ...prev,
        { name: file.name, size: file.size, status: 'pending', message: t('act.upload.reading'), _key: key } as FileItem & { _key: string },
      ])
      snapshotFile(file)
        .then((blob) => {
          setItems((prev) =>
            prev.map((i) =>
              (i as FileItem & { _key?: string })._key === key
                ? { ...i, blob, message: undefined }
                : i
            )
          )
        })
        .catch(() => {
          setItems((prev) =>
            prev.map((i) =>
              (i as FileItem & { _key?: string })._key === key
                ? { ...i, status: 'error', message: t('act.upload.readFailed') }
                : i
            )
          )
        })
    })
  }, [t])

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(false)
      if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files)
    },
    [addFiles]
  )

  async function upload() {
    // Only files that have finished snapshotting are ready to send.
    const ready = items.filter((i) => i.status === 'pending' && i.blob)
    if (!ready.length) return

    setBusy(true)
    setItems((prev) =>
      prev.map((i) => (i.status === 'pending' && i.blob ? { ...i, status: 'uploading' } : i))
    )

    const form = new FormData()
    ready.forEach((i) => form.append('files', i.blob as Blob, i.name))

    try {
      const res = await http('/api/activities/upload', { method: 'POST', body: form })

      // Read the response as text first so we can surface non-JSON errors
      // (500 HTML pages, 413 payload-too-large, ngrok error pages, etc.)
      const raw = await res.text()
      let json: {
        results?: { filename: string; status: FileStatus; message?: string; activityId?: string }[]
        created?: number
        error?: string
      } = {}
      try {
        json = raw ? JSON.parse(raw) : {}
      } catch {
        // Non-JSON response (HTML error page, proxy limit, ...): never show it, map the status.
        const message = friendlyApiError(locale, res.status, undefined)
        setItems((prev) =>
          prev.map((i) => (i.status === 'uploading' ? { ...i, status: 'error', message } : i))
        )
        return
      }

      // Top-level error (401/400/etc.) with no per-file results
      if (!json.results && json.error) {
        const message = friendlyApiError(locale, res.status, json.error)
        setItems((prev) =>
          prev.map((i) => (i.status === 'uploading' ? { ...i, status: 'error', message } : i))
        )
        return
      }

      const byName = new Map<
        string,
        { status: FileStatus; message?: string; activityId?: string }
      >()
      for (const r of json.results ?? []) {
        byName.set(r.filename, {
          status: r.status,
          // Only translated server messages are shown. Raw importer text is replaced.
          message:
            r.status === 'error'
              ? isTranslatedApiMessage(r.message, locale)
                ? r.message
                : t('act.upload.fileError')
              : undefined,
          activityId: r.activityId,
        })
      }

      setItems((prev) =>
        prev.map((i) => {
          const r = byName.get(i.name)
          return r ? { ...i, ...r } : i
        })
      )

      if ((json.created ?? 0) > 0) {
        router.refresh()
        onDone?.()
      }
    } catch {
      const message = friendlyNetworkError(locale)
      setItems((prev) =>
        prev.map((i) =>
          i.status === 'uploading' ? { ...i, status: 'error', message: t('act.upload.failed', { message }) } : i
        )
      )
    } finally {
      setBusy(false)
    }
  }

  const pendingCount = items.filter((i) => i.status === 'pending' && i.blob).length
  const readingCount = items.filter((i) => i.status === 'pending' && !i.blob).length

  return (
    <div className="space-y-4">
      {/* Drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
        className={cn(
          'flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-10 text-center cursor-pointer transition-colors',
          dragging
            ? 'border-[var(--primary)] bg-[var(--primary)]/5'
            : 'border-[var(--border)] hover:border-[var(--primary)]/50 hover:bg-[var(--muted)]/40'
        )}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          className="size-8 text-[var(--muted-foreground)]"
          aria-hidden
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" y1="3" x2="12" y2="15" />
        </svg>
        <p className="text-sm font-medium text-[var(--foreground)]">
          {t('act.upload.dropHere')}
        </p>
        <p className="text-xs text-[var(--muted-foreground)]">{t('act.upload.orBrowse')}</p>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => e.target.files && addFiles(e.target.files)}
        />
      </div>

      {/* File list */}
      {items.length > 0 && (
        <ul className="space-y-1.5">
          {items.map((item, idx) => (
            <li
              key={`${item.name}-${idx}`}
              className="flex items-center gap-3 rounded-md border border-[var(--border)] px-3 py-2 text-sm"
            >
              <StatusIcon status={item.status} />
              <span className="flex-1 truncate">{item.name}</span>
              <span className="text-xs text-[var(--muted-foreground)]">
                {item.message ?? statusLabel(item.status, t)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {(pendingCount > 0 || readingCount > 0) && (
        <Button className="w-full" onClick={upload} disabled={busy || pendingCount === 0}>
          {busy
            ? t('act.upload.uploading')
            : readingCount > 0
              ? t('act.upload.readingFiles')
              : t(pendingCount === 1 ? 'act.upload.one' : 'act.upload.many', { n: pendingCount })}
        </Button>
      )}
    </div>
  )
}

function statusLabel(status: FileStatus, t: TFunction): string {
  switch (status) {
    case 'pending':
      return t('act.upload.ready')
    case 'uploading':
      return t('act.upload.uploading')
    case 'created':
      return t('act.upload.added')
    case 'duplicate':
      return t('act.upload.duplicate')
    case 'error':
      return t('act.upload.error')
  }
}

function StatusIcon({ status }: { status: FileStatus }) {
  if (status === 'uploading') {
    return (
      <svg className="size-4 animate-spin text-[var(--muted-foreground)]" viewBox="0 0 24 24" fill="none" aria-hidden>
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
    )
  }
  const color =
    status === 'created'
      ? 'text-green-500'
      : status === 'duplicate'
        ? 'text-amber-500'
        : status === 'error'
          ? 'text-red-500'
          : 'text-[var(--muted-foreground)]'
  const path =
    status === 'created'
      ? 'M20 6 9 17l-5-5' // check
      : status === 'error'
        ? 'M18 6 6 18M6 6l12 12' // x
        : 'M12 2v20M2 12h20' // dot-ish placeholder for pending/duplicate
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={cn('size-4', color)} aria-hidden>
      <path d={path} />
    </svg>
  )
}
