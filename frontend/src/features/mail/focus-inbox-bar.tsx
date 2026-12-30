import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { HugeiconsIcon } from '@hugeicons/react'
import { FilterHorizontalIcon, RefreshIcon } from '@hugeicons/core-free-icons'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useDelayedFlag } from '@/hooks/use-delayed-flag'
import { cn } from '@/lib/utils'
import { formatFullTime } from './format'
import type { FocusInboxControl, MailSyncSummary } from './focus-inbox-state'
import { useManualSync } from './use-manual-sync'

function CurrentSyncIndicator({
  summary,
  onRefreshSync,
}: {
  summary: MailSyncSummary
  onRefreshSync?: (accountId: string) => Promise<void>
}) {
  const { t } = useTranslation('mail')
  const canRefresh = summary.scope === 'single' && Boolean(summary.accountId) && Boolean(onRefreshSync)
  const refresh = useCallback(
    () => summary.accountId && onRefreshSync ? onRefreshSync(summary.accountId) : Promise.resolve(),
    [summary.accountId, onRefreshSync],
  )
  const { refreshing, refresh: triggerRefresh } = useManualSync(canRefresh ? summary.sync : undefined, refresh)
  const turning = useDelayedFlag(refreshing, 400, 700)
  const busy = summary.sync?.phase === 'syncing' || refreshing || turning
  const label = summary.accountLabel ?? ''

  let statusText: string
  if (summary.phase === 'unknown') statusText = t('syncSummaryUnknown')
  else if (summary.phase === 'failed') statusText = summary.scope === 'single'
    ? t('syncSummaryFailed')
    : t('syncSummaryFailedCount', { count: summary.failedCount })
  else if (summary.phase === 'syncing') statusText = summary.scope === 'single'
    ? t('syncSummarySyncingSingle')
    : t('syncSummarySyncing', { count: summary.syncingCount })
  else if (summary.lastSyncedAt) statusText = summary.scope === 'single'
    ? t('lastSyncSucceededAt', { time: formatFullTime(summary.lastSyncedAt) })
    : t('syncSummaryLastSucceeded', { time: formatFullTime(summary.lastSyncedAt) })
  else statusText = t('syncSummaryNeverSynced')

  const dotClass = summary.phase === 'failed'
    ? 'bg-destructive'
    : summary.phase === 'syncing'
      ? 'bg-amber-500'
      : summary.phase === 'idle' && summary.lastSyncedAt
        ? 'bg-emerald-500'
        : 'bg-muted-foreground/40'

  return (
    <div data-slot="current-sync-status" className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', dotClass)} />
      <span
        role="status"
        className="min-w-0 truncate"
        title={summary.failureMessage ?? statusText}
      >
        {statusText}
      </span>
      {canRefresh && onRefreshSync && summary.accountId && (
        <Tooltip>
          <TooltipTrigger
            render={(
              <button
                type="button"
                aria-label={busy ? t('syncingAccount', { label }) : t('syncAccount', { label })}
                aria-disabled={busy}
                onClick={() => { if (!busy) triggerRefresh() }}
                className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <HugeiconsIcon
                  icon={RefreshIcon}
                  strokeWidth={2}
                  className={cn('size-3', turning && 'animate-spin [animation-duration:1.4s] motion-reduce:animate-none')}
                />
              </button>
            )}
          />
          <TooltipContent side="top">
            {busy ? t('syncingAccount', { label }) : t('syncAccount', { label })}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}

export function FocusInboxBar({
  focus,
  sync,
  onRefreshSync,
}: {
  focus?: FocusInboxControl
  sync?: MailSyncSummary | null
  onRefreshSync?: (accountId: string) => Promise<void>
}) {
  const { t } = useTranslation('mail')
  if (!focus && !sync) return null
  return (
    <div data-slot="focus-inbox-bar" className="flex min-h-5 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-2">
      {focus && (
        <Tooltip>
          <TooltipTrigger
            render={(
              <button
                type="button"
                aria-pressed={focus.active}
                onClick={focus.onToggle}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-4 outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  focus.active
                    ? 'border-primary/45 bg-primary/10 font-medium text-foreground'
                    : 'border-input bg-background/60 text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <HugeiconsIcon icon={FilterHorizontalIcon} className="size-3" aria-hidden />
                {t('focusInbox')}
              </button>
            )}
          />
          <TooltipContent side="bottom" className="max-w-64 flex-col items-start gap-1">
            <p className="font-medium">{t('focusInbox')}</p>
            <p className="text-muted-foreground">{t('focusInboxHint')}</p>
          </TooltipContent>
        </Tooltip>
      )}
      {sync && (
        <div className="ml-auto min-w-0">
          <CurrentSyncIndicator summary={sync} onRefreshSync={onRefreshSync} />
        </div>
      )}
    </div>
  )
}
