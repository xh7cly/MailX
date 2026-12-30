import type { AccountSyncState, InboxView, SyncPhase } from '@/generated/accounts'
import { visibleSyncFailure } from '@/features/accounts/sync-quiet'

export type MailSyncSummary = {
  scope: 'single' | 'multiple'
  accountId: string | null
  accountLabel: string | null
  accountCount: number
  phase: SyncPhase | 'unknown'
  syncingCount: number
  failedCount: number
  /** Only a real successful round reported by the backend; null when none exists. */
  lastSyncedAt: string | null
  failureMessage: string | null
  sync: AccountSyncState | undefined
}

export type MailSyncAccount = {
  id: string
  displayName: string
  sync: AccountSyncState | undefined
}

export type FocusInboxControl = {
  active: boolean
  onToggle: () => void
}

function latestTimestamp(values: string[]): string | null {
  let best: string | null = null
  let bestTime = Number.NEGATIVE_INFINITY
  for (const value of values) {
    const time = Date.parse(value)
    if (Number.isNaN(time)) continue
    if (time > bestTime) {
      bestTime = time
      best = value
    }
  }
  return best
}

/**
 * Summarizes the real sync state of the accounts in the current view. Never
 * invents a last-success time: a single account uses its own `lastSyncedAt`,
 * and multiple accounts only show a time when every account has one.
 */
export function summarizeMailSync(accounts: readonly MailSyncAccount[]): MailSyncSummary | null {
  if (accounts.length === 0) return null
  const failures = accounts
    .map((account) => ({ account, failure: visibleSyncFailure(account.sync) }))
    .filter((entry) => entry.failure !== null)
  const syncing = accounts.filter((account) => !visibleSyncFailure(account.sync) && account.sync?.phase === 'syncing')
  const knownStates = accounts.map((account) => account.sync).filter((sync): sync is AccountSyncState => sync !== undefined)
  const unknownCount = accounts.length - knownStates.length

  let phase: MailSyncSummary['phase']
  if (failures.length > 0) phase = 'failed'
  else if (syncing.length > 0) phase = 'syncing'
  else if (unknownCount > 0) phase = 'unknown'
  else phase = 'idle'

  const lastSyncedAt = accounts.length === 1
    ? accounts[0]?.sync?.lastSyncedAt ?? null
    : accounts.every((account) => Boolean(account.sync?.lastSyncedAt))
      ? latestTimestamp(accounts.map((account) => account.sync!.lastSyncedAt!))
      : null

  return {
    scope: accounts.length === 1 ? 'single' : 'multiple',
    accountId: accounts.length === 1 ? accounts[0]!.id : null,
    accountLabel: accounts.length === 1 ? accounts[0]!.displayName : null,
    accountCount: accounts.length,
    phase,
    syncingCount: syncing.length,
    failedCount: failures.length,
    lastSyncedAt,
    failureMessage: failures[0]?.failure?.message ?? null,
    sync: accounts.length === 1 ? accounts[0]!.sync : undefined,
  }
}

/**
 * The Focus Inbox shortcut only changes the view setting. Going back restores
 * the previous layout (defaulting to Simple List if that value is unavailable).
 */
export function focusInboxToggle(current: InboxView, restore: InboxView): { next: InboxView; restore: InboxView } {
  if (current === 'focused') {
    const next = restore === 'focused' ? 'simple' : restore
    return { next, restore: next }
  }
  return { next: 'focused', restore: current }
}
