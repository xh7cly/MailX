import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HugeiconsIcon } from '@hugeicons/react'
import { Attachment01Icon, Cancel01Icon, Search01Icon } from '@hugeicons/core-free-icons'
import type { Account, AttachmentSummary, EmailSummary } from '@/generated/accounts'
import type { MailxClient } from '@/lib/mailx-client'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ErrorNotice } from '@/components/error-notice'
import { TitleBarActions } from '@/features/window-chrome/title-bar'
import { errorText } from '@/i18n/errors'
import { cn } from '@/lib/utils'
import {
  ATTACHMENT_TYPE_FILTERS,
  AttachmentCenterSearch,
  type AttachmentCenterRow,
  type AttachmentTypeFilter,
} from './attachment-center-search'
import { displayName, formatFullTime, formatListTime } from './format'
import { SnippetText } from './search-highlight-text'

export type AttachmentCenterSearchClient = Pick<MailxClient, 'listEmails' | 'getEmail'>
export type AttachmentCenterAccount = Pick<Account, 'id' | 'displayName'>

const TYPE_LABEL_KEYS = {
  pdf: 'attachmentCenterTypePdf',
  spreadsheet: 'attachmentCenterTypeSpreadsheet',
  document: 'attachmentCenterTypeDocument',
  image: 'attachmentCenterTypeImage',
  archive: 'attachmentCenterTypeArchive',
} as const satisfies Record<AttachmentTypeFilter, string>

function TypeChip({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'rounded-full border px-2.5 py-0.5 text-[11px] leading-5 outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        active
          ? 'border-primary/45 bg-primary/10 font-medium text-foreground'
          : 'border-input bg-background/60 text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {label}
    </button>
  )
}

function AttachmentEmailRow({
  row,
  accountName,
  onOpen,
}: {
  row: AttachmentCenterRow
  accountName: string | null
  onOpen: (email: EmailSummary) => void
}) {
  const { t } = useTranslation('mail')
  const { email } = row
  const subject = email.subject.trim() || t('noSubject')
  const matchedFiles = row.matchedAttachments
    ?.map((attachment: AttachmentSummary) => attachment.filename.trim() || t('unnamedAttachment'))
    .filter(Boolean)
    .join(' · ')
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(email)}
        className="group flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left outline-hidden transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span aria-hidden className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <HugeiconsIcon icon={Attachment01Icon} className="size-3.5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{subject}</span>
            <span className="shrink-0 text-[11px] text-muted-foreground" title={formatFullTime(email.receivedAt)}>
              {formatListTime(email.receivedAt)}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="truncate">{displayName(email.from)}</span>
            {accountName && (
              <>
                <span aria-hidden>·</span>
                <span className="truncate">{accountName}</span>
              </>
            )}
          </span>
          {matchedFiles ? (
            <span className="truncate text-[11px] text-foreground/70">
              {t('attachmentCenterMatchedFiles', { files: matchedFiles })}
            </span>
          ) : email.matchSnippet && email.matchSnippet.length > 0 ? (
            <span className="line-clamp-1 text-[11px] text-muted-foreground">
              <SnippetText segments={email.matchSnippet} />
            </span>
          ) : null}
          <span className="mt-0.5 inline-flex w-fit items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
            <HugeiconsIcon icon={Attachment01Icon} className="size-2.5" aria-hidden />
            {t('attachmentCenterEmailBadge')}
          </span>
        </span>
      </button>
    </li>
  )
}

export function AttachmentCenterDialog({
  open,
  onOpenChange,
  client,
  accountIds,
  accounts = [],
  onOpenEmail,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  client: AttachmentCenterSearchClient
  accountIds: string[] | null
  accounts?: readonly AttachmentCenterAccount[]
  onOpenEmail: (email: EmailSummary) => void
}) {
  const { t } = useTranslation('mail')
  const filenameInputId = useId()
  const [filenameInput, setFilenameInput] = useState('')
  const [filenameQuery, setFilenameQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<AttachmentTypeFilter | null>(null)
  const [rows, setRows] = useState<AttachmentCenterRow[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryToken, setRetryToken] = useState(0)
  const loaderRef = useRef<AttachmentCenterSearch | null>(null)
  const loadingMoreRef = useRef(false)
  const filenameQueryRef = useRef('')
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const accountIdsKey = accountIds === null ? '*' : [...accountIds].sort().join('\u0000')
  const accountNames = useMemo(() => new Map(accounts.map((account) => [account.id, account.displayName])), [accounts])
  const loading = status === 'loading'

  const cancelActiveLoader = () => {
    const loader = loaderRef.current
    if (!loader) return
    loader.cancel()
    loaderRef.current = null
  }

  const beginLoading = () => {
    cancelActiveLoader()
    loadingMoreRef.current = false
    setRows([])
    setHasMore(false)
    setError(null)
    setLoadingMore(false)
    setStatus('loading')
  }

  const applyFilenameQuery = (next: string) => {
    if (filenameQueryRef.current === next) return
    filenameQueryRef.current = next
    setFilenameQuery(next)
    beginLoading()
  }

  const handleFilenameChange = (value: string) => {
    setFilenameInput(value)
    if (searchTimerRef.current !== null) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
    if (!value.trim()) {
      applyFilenameQuery('')
      return
    }
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = null
      applyFilenameQuery(value.trim())
    }, 180)
  }

  useEffect(() => () => {
    if (searchTimerRef.current !== null) clearTimeout(searchTimerRef.current)
  }, [])

  useEffect(() => {
    if (!open) {
      loaderRef.current = null
      return
    }
    const scopedAccountIds = accountIdsKey === '*'
      ? null
      : accountIdsKey === '' ? [] : accountIdsKey.split('\u0000')
    const loader = new AttachmentCenterSearch(client, {
      accountIds: scopedAccountIds,
      filename: filenameQuery,
      typeFilter,
    })
    loaderRef.current = loader
    let cancelled = false
    void loader.loadMore()
      .then((page) => {
        if (cancelled || loaderRef.current !== loader) return
        setRows(page.rows)
        setHasMore(page.hasMore)
        setStatus('ready')
      })
      .catch((cause: unknown) => {
        if (cancelled || loaderRef.current !== loader) return
        setError(errorText(cause))
        setStatus('error')
      })
    return () => {
      cancelled = true
      loader.cancel()
      if (loaderRef.current === loader) loaderRef.current = null
    }
  }, [open, client, accountIdsKey, filenameQuery, typeFilter, retryToken])

  const loadMore = useCallback(() => {
    const loader = loaderRef.current
    if (!loader || loadingMoreRef.current) return
    loadingMoreRef.current = true
    setLoadingMore(true)
    void loader.loadMore()
      .then((page) => {
        if (loaderRef.current !== loader) return
        setRows((previous) => [...previous, ...page.rows])
        setHasMore(page.hasMore)
      })
      .catch((cause: unknown) => {
        if (loaderRef.current !== loader) return
        setError(errorText(cause))
      })
      .finally(() => {
        if (loaderRef.current !== loader) return
        loadingMoreRef.current = false
        setLoadingMore(false)
      })
  }, [])

  const clearFilename = () => {
    if (searchTimerRef.current !== null) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
    setFilenameInput('')
    applyFilenameQuery('')
  }

  const resetFilters = () => {
    if (searchTimerRef.current !== null) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = null
    }
    setFilenameInput('')
    const queryChanged = filenameQueryRef.current !== ''
    if (queryChanged) {
      filenameQueryRef.current = ''
      setFilenameQuery('')
    }
    const typeChanged = typeFilter !== null
    if (typeChanged) setTypeFilter(null)
    if (queryChanged || typeChanged) beginLoading()
  }

  const selectTypeFilter = (next: AttachmentTypeFilter | null) => {
    if (next === typeFilter) return
    setTypeFilter(next)
    beginLoading()
  }

  const retry = () => {
    beginLoading()
    setRetryToken((token) => token + 1)
  }

  const hasFilters = filenameQuery.length > 0 || typeFilter !== null

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) cancelActiveLoader()
    onOpenChange(nextOpen)
  }

  const openEmail = (email: EmailSummary) => {
    handleOpenChange(false)
    onOpenEmail(email)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[min(82vh,44rem)] gap-0 overflow-hidden p-0 sm:max-w-[44rem]">
        <div className="flex min-h-0 flex-col overflow-hidden" data-slot="attachment-center">
          <DialogHeader className="shrink-0 gap-1 border-b px-4 py-3 pr-10">
            <DialogTitle className="flex items-center gap-2 text-sm font-semibold">
              <HugeiconsIcon icon={Attachment01Icon} className="size-4 text-primary" aria-hidden />
              {t('attachmentCenter')}
            </DialogTitle>
            <DialogDescription>{t('attachmentCenterDescription')}</DialogDescription>
          </DialogHeader>

          <div className="flex shrink-0 flex-col gap-2 border-b px-4 py-3">
            <div className="relative">
              <HugeiconsIcon
                icon={Search01Icon}
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id={filenameInputId}
                autoFocus
                value={filenameInput}
                maxLength={220}
                onChange={(event) => handleFilenameChange(event.target.value)}
                placeholder={t('attachmentCenterFilenamePlaceholder')}
                aria-label={t('attachmentCenterFilenameLabel')}
                className="h-8 pr-8 pl-8 text-xs"
              />
              {filenameInput && (
                <button
                  type="button"
                  aria-label={t('attachmentCenterClearFilename')}
                  onClick={clearFilename}
                  className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <HugeiconsIcon icon={Cancel01Icon} className="size-3.5" aria-hidden />
                </button>
              )}
            </div>
            <div
              role="group"
              aria-label={t('attachmentCenterTypeFilterLabel')}
              className="flex flex-wrap items-center gap-1.5"
            >
              <TypeChip active={typeFilter === null} label={t('attachmentCenterTypeAll')} onClick={() => selectTypeFilter(null)} />
              {ATTACHMENT_TYPE_FILTERS.map((type) => (
                <TypeChip
                  key={type}
                  active={typeFilter === type}
                  label={t(TYPE_LABEL_KEYS[type])}
                  onClick={() => selectTypeFilter(type)}
                />
              ))}
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">{t('attachmentCenterScopeNote')}</p>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            {loading ? (
              <div role="status" className="flex items-center justify-center gap-2 px-4 py-10 text-xs text-muted-foreground">
                <Spinner />
                {t('attachmentCenterLoading')}
              </div>
            ) : error ? (
              <div className="px-3 py-4">
                <ErrorNotice
                  message={t('attachmentCenterLoadFailed')}
                  detail={error}
                  actionLabel={t('attachmentCenterRetry')}
                  onAction={retry}
                />
              </div>
            ) : rows.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <HugeiconsIcon icon={Attachment01Icon} className="size-4" />
                </span>
                <p className="text-xs font-medium text-foreground">
                  {hasFilters ? t('attachmentCenterNoMatches') : t('attachmentCenterEmpty')}
                </p>
                <p className="max-w-sm text-[11px] leading-snug text-muted-foreground">
                  {hasFilters ? t('attachmentCenterNoMatchesHint') : t('attachmentCenterEmptyHint')}
                </p>
                {hasFilters && (
                  <Button type="button" variant="outline" size="sm" className="mt-1 h-7 text-xs" onClick={resetFilters}>
                    {t('attachmentCenterResetFilters')}
                  </Button>
                )}
              </div>
            ) : (
              <ul className="flex flex-col gap-0.5" aria-label={t('attachmentCenterResultsLabel')}>
                {rows.map((row) => (
                  <AttachmentEmailRow
                    key={row.email.id}
                    row={row}
                    accountName={accountNames.get(row.email.accountId) ?? null}
                    onOpen={openEmail}
                  />
                ))}
              </ul>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-2 text-[11px] text-muted-foreground">
            <span role="status">
              {!loading && !error && rows.length > 0
                ? t('attachmentCenterLoadedCount', { count: rows.length })
                : null}
            </span>
            {hasMore && !loading && !error && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={loadingMore}
                onClick={loadMore}
              >
                {loadingMore ? t('attachmentCenterLoadingMore') : t('attachmentCenterLoadMore')}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function AttachmentCenterButton({
  client,
  accountIds,
  accounts,
  onOpenEmail,
}: {
  client: AttachmentCenterSearchClient
  accountIds: string[] | null
  accounts?: readonly AttachmentCenterAccount[]
  onOpenEmail: (email: EmailSummary) => void
}) {
  const { t } = useTranslation('mail')
  const [open, setOpen] = useState(false)
  const label = t('attachmentCenter')
  return (
    <>
      <TitleBarActions
        side="trailing"
        order={-1}
        overflow={{
          id: 'attachment-center',
          priority: 4,
          label,
          icon: <HugeiconsIcon icon={Attachment01Icon} className="size-4" />,
          onSelect: () => setOpen(true),
        }}
      >
        <Tooltip>
          <TooltipTrigger
            render={(
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-xs"
                aria-label={label}
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => setOpen(true)}
              >
                <HugeiconsIcon icon={Attachment01Icon} className="size-4" />
                <span>{label}</span>
              </Button>
            )}
          />
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      </TitleBarActions>
      {open && (
        <AttachmentCenterDialog
          open
          onOpenChange={setOpen}
          client={client}
          accountIds={accountIds}
          accounts={accounts}
          onOpenEmail={onOpenEmail}
        />
      )}
    </>
  )
}
