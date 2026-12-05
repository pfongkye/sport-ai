'use client'

import { Pause, Play, RotateCcw } from 'lucide-react'
import { useT } from '@/lib/i18n/client'
import { formatDuration } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import type { PlaybackApi } from './use-playback'

export interface PlaybackReadoutItem {
  key: string
  label: string
  value: string
}

/**
 * Play/pause, restart, speed (chips; activities adapt them to the run length), a native range scrubber (arrow keys
 * work out of the box) and a live readout. Presentational: state comes from usePlayback.
 */
export function PlaybackControls({
  playback,
  readout,
  groupLabel,
  note,
  speedHint,
  compact = false,
  className,
}: {
  playback: PlaybackApi
  readout: PlaybackReadoutItem[]
  /** Accessible name of the group. Defaults to the activity wording. */
  groupLabel?: string
  /** Always-visible line under the readout (route animation disclaimer). */
  note?: string
  /** Optional second line on each speed chip (e.g. the approximate replay length). */
  speedHint?: (speed: number) => string
  /** Tighter layout for the fullscreen overlay panel. */
  compact?: boolean
  className?: string
}) {
  const t = useT()
  const { time, duration, playing, speed } = playback
  const elapsed = formatDuration(Math.floor(time))
  const total = formatDuration(Math.floor(duration))
  return (
    <div
      className={className ?? (compact ? 'space-y-2' : 'mt-3 space-y-3')}
      data-testid="playback-controls"
      role="group"
      aria-label={groupLabel ?? t('playback.group')}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="icon"
          onClick={playback.toggle}
          aria-label={playing ? t('playback.pause') : t('playback.play')}
          data-testid="playback-toggle"
        >
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="outline"
          onClick={playback.restart}
          aria-label={t('playback.restart')}
          data-testid="playback-restart"
        >
          <RotateCcw aria-hidden />
        </Button>
        <div className="ml-auto flex gap-1" role="group" aria-label={t('playback.speed')}>
          {playback.speeds.map((s) => (
            <Button
              key={s}
              type="button"
              size="sm"
              className={speedHint ? 'h-auto py-1' : undefined}
              variant={s === speed ? 'default' : 'outline'}
              aria-pressed={s === speed}
              onClick={() => playback.setSpeed(s)}
            >
              {speedHint ? (
                <span className="flex flex-col items-center leading-tight">
                  <span>{s}x</span>
                  <span className="text-[10px] font-normal opacity-80">{speedHint(s)}</span>
                </span>
              ) : (
                `${s}x`
              )}
            </Button>
          ))}
        </div>
      </div>
      <input
        type="range"
        className="w-full accent-[var(--primary)]"
        min={0}
        max={Math.floor(duration)}
        step={1}
        value={Math.floor(time)}
        onChange={(e) => playback.seek(Number(e.target.value))}
        aria-label={t('playback.scrubber')}
        aria-valuetext={t('playback.elapsedOf', { elapsed, total })}
        data-testid="playback-scrubber"
      />
      <dl
        className={compact ? 'flex flex-wrap gap-x-5 gap-y-1 text-sm' : 'grid grid-cols-2 gap-3 sm:grid-cols-4'}
        aria-live="off"
      >
        <div>
          <dt className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">{t('playback.elapsed')}</dt>
          <dd className="font-semibold tabular-nums" data-testid="playback-elapsed">
            {elapsed}
          </dd>
        </div>
        {readout.map((r) => (
          <div key={r.key}>
            <dt className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">{r.label}</dt>
            <dd className="font-semibold tabular-nums" data-testid={`playback-${r.key}`}>
              {r.value}
            </dd>
          </div>
        ))}
      </dl>
      {note && (
        <p className="text-xs text-[var(--muted-foreground)]" data-testid="playback-note">
          {note}
        </p>
      )}
    </div>
  )
}
