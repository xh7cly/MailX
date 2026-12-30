import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@/test/render'
import userEvent from '@testing-library/user-event'
import type { AccountSyncState } from '@/generated/accounts'
import { FocusInboxBar } from './focus-inbox-bar'
import { focusInboxToggle, summarizeMailSync, type MailSyncAccount } from './focus-inbox-state'

function sync(overrides: Partial<AccountSyncState> = {}): AccountSyncState {
  return {
    accountId: 'a1',
    mailboxSourceId: 'src-1',
    generation: 1,
    sequence: 1,
    folderRevision: 1,
    folders: [],
    phase: 'idle',
    lastSyncedAt: '2026-10-18T08:00:00.000Z',
    failure: null,
    failureSince: null,
    ...overrides,
  }
}

function account(id: string, displayName: string, state: AccountSyncState | undefined): MailSyncAccount {
  return { id, displayName, sync: state }
}

describe('summarizeMailSync', () => {
  it('returns null without accounts', () => {
    expect(summarizeMailSync([])).toBeNull()
  })

  it('shows a single account real success time only when present', () => {
    const withTime = summarizeMailSync([account('a1', '工作邮箱', sync())])
    expect(withTime?.scope).toBe('single')
    expect(withTime?.phase).toBe('idle')
    expect(withTime?.lastSyncedAt).toBe('2026-10-18T08:00:00.000Z')

    const withoutTime = summarizeMailSync([account('a1', '工作邮箱', sync({ lastSyncedAt: null }))])
    expect(withoutTime?.phase).toBe('idle')
    expect(withoutTime?.lastSyncedAt).toBeNull()

    const unknown = summarizeMailSync([account('a1', '工作邮箱', undefined)])
    expect(unknown?.phase).toBe('unknown')
    expect(unknown?.lastSyncedAt).toBeNull()
  })

  it('reports failures and syncing across accounts without inventing a success time', () => {
    const failure = { code: 'authentication' as const, message: '登录失败', detail: null, willRetry: false }
    const failed = summarizeMailSync([
      account('a1', '工作邮箱', sync({ phase: 'failed', failure, failureSince: '2026-10-18T07:00:00.000Z' })),
      account('a2', '个人邮箱', sync({ lastSyncedAt: null })),
    ])
    expect(failed?.scope).toBe('multiple')
    expect(failed?.phase).toBe('failed')
    expect(failed?.failedCount).toBe(1)
    expect(failed?.failureMessage).toBe('登录失败')
    expect(failed?.lastSyncedAt).toBeNull()

    const syncing = summarizeMailSync([
      account('a1', '工作邮箱', sync({ phase: 'syncing' })),
      account('a2', '个人邮箱', sync({ phase: 'syncing' })),
    ])
    expect(syncing?.phase).toBe('syncing')
    expect(syncing?.syncingCount).toBe(2)
  })

  it('shows the latest success time for multiple accounts only when every account has one', () => {
    const allSynced = summarizeMailSync([
      account('a1', '工作邮箱', sync({ lastSyncedAt: '2026-10-18T08:00:00.000Z' })),
      account('a2', '个人邮箱', sync({ accountId: 'a2', lastSyncedAt: '2026-10-18T09:30:00.000Z' })),
    ])
    expect(allSynced?.lastSyncedAt).toBe('2026-10-18T09:30:00.000Z')

    const partial = summarizeMailSync([
      account('a1', '工作邮箱', sync({ lastSyncedAt: null })),
      account('a2', '个人邮箱', sync({ accountId: 'a2', lastSyncedAt: '2026-10-18T09:30:00.000Z' })),
    ])
    expect(partial?.lastSyncedAt).toBeNull()
  })
})

describe('focusInboxToggle', () => {
  it('turns Focus inbox on, restores the previous layout, and falls back to Simple List', () => {
    expect(focusInboxToggle('simple', 'simple')).toEqual({ next: 'focused', restore: 'simple' })
    expect(focusInboxToggle('split', 'simple')).toEqual({ next: 'focused', restore: 'split' })
    expect(focusInboxToggle('focused', 'split')).toEqual({ next: 'split', restore: 'split' })
    expect(focusInboxToggle('focused', 'focused')).toEqual({ next: 'simple', restore: 'simple' })
  })
})

describe('FocusInboxBar', () => {
  it('toggles Focus inbox and exposes the current account sync time and manual refresh', async () => {
    const onToggle = vi.fn()
    const onRefreshSync = vi.fn(async () => undefined)
    const state = sync()
    const user = userEvent.setup()
    render(
      <FocusInboxBar
        focus={{ active: false, onToggle }}
        sync={summarizeMailSync([account('a1', '工作邮箱', state)])}
        onRefreshSync={onRefreshSync}
      />,
    )
    const focusButton = screen.getByRole('button', { name: '专注收件' })
    expect(focusButton).toHaveAttribute('aria-pressed', 'false')
    await user.click(focusButton)
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/最近同步成功：/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '立即同步 工作邮箱' }))
    await waitFor(() => expect(onRefreshSync).toHaveBeenCalledWith('a1'))
  })

  it('does not fabricate a last success time before the first completed sync', () => {
    render(
      <FocusInboxBar
        focus={{ active: true, onToggle: vi.fn() }}
        sync={summarizeMailSync([account('a1', '工作邮箱', sync({ lastSyncedAt: null }))])}
        onRefreshSync={vi.fn(async () => undefined)}
      />,
    )
    expect(screen.getByRole('button', { name: '专注收件' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('尚未完成首次同步')).toBeInTheDocument()
    expect(screen.queryByText(/最近同步成功/)).not.toBeInTheDocument()
  })

  it('summarizes multiple syncing accounts without duplicating per-account refresh', () => {
    render(
      <FocusInboxBar
        sync={summarizeMailSync([
          account('a1', '工作邮箱', sync({ phase: 'syncing' })),
          account('a2', '个人邮箱', sync({ accountId: 'a2', phase: 'syncing' })),
        ])}
        onRefreshSync={vi.fn(async () => undefined)}
      />,
    )
    expect(screen.getByText('正在同步 2 个账号')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /立即同步/ })).not.toBeInTheDocument()
  })
})
