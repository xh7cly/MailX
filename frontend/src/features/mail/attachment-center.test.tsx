import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@/test/render'
import userEvent from '@testing-library/user-event'
import { withTitleBar } from '@/test/title-bar'
import type { AttachmentSummary, EmailDetail, EmailPage, EmailSummary } from '@/generated/accounts'
import {
  AttachmentCenterButton,
  AttachmentCenterDialog,
  type AttachmentCenterSearchClient,
} from './attachment-center'

function summary(id: string, subject: string, receivedAt = '2026-10-18T10:00:00.000Z'): EmailSummary {
  return {
    id,
    accountId: 'a1',
    folderId: 'INBOX',
    subject,
    from: { name: '财务部', address: 'finance@example.test' },
    to: { addresses: [], total: 0 },
    preview: '',
    receivedAt,
    isRead: false,
    isStarred: false,
    hasAttachment: true,
    bodyState: 'ready',
    previewState: 'ready',
    offlineState: 'headersOnly',
    pendingChanges: false,
    localOnly: false,
    archived: false,
    matchSnippet: null,
    senderGroup: null,
    categoryGroup: null,
  } as unknown as EmailSummary
}

function attachment(filename: string, mimeType: string): AttachmentSummary {
  return { id: filename, filename, mimeType, size: 1024, isInline: false }
}

function page(items: EmailSummary[], nextCursor: string | null = null): EmailPage {
  return {
    items,
    nextCursor,
    coverage: {
      headersComplete: true,
      bodiesComplete: true,
      indexedBodies: 0,
      syncedAfter: null,
      syncedBefore: null,
      windowCapped: false,
      historyReachedEnd: nextCursor === null,
    },
  }
}

function detail(attachments: AttachmentSummary[]): EmailDetail {
  return { attachments } as unknown as EmailDetail
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function mockClient() {
  const listEmails = vi.fn()
  const getEmail = vi.fn()
  const client = { listEmails, getEmail } as unknown as AttachmentCenterSearchClient
  return { client, listEmails, getEmail }
}

function renderDialog(client: AttachmentCenterSearchClient, onOpenEmail = vi.fn(), onOpenChange = vi.fn()) {
  render(
    <AttachmentCenterDialog
      open
      onOpenChange={onOpenChange}
      client={client}
      accountIds={['a1']}
      accounts={[{ id: 'a1', displayName: '工作邮箱' }]}
      onOpenEmail={onOpenEmail}
    />,
  )
  return { onOpenEmail, onOpenChange }
}

describe('AttachmentCenterDialog', () => {
  it('queries all locally indexed accounts with has:attachment, labels results as email-with-attachments, and opens a result', async () => {
    const { client, listEmails } = mockClient()
    const email = summary('e1', '季度报告')
    listEmails.mockResolvedValue(page([email]))
    const user = userEvent.setup()
    const { onOpenEmail, onOpenChange } = renderDialog(client)

    expect(await screen.findByText('季度报告')).toBeInTheDocument()
    expect(screen.getByText(/仅查询当前分组内/)).toHaveTextContent('含附件邮件')
    expect(screen.getAllByText('含附件邮件').length).toBeGreaterThan(0)
    expect(listEmails).toHaveBeenCalledWith(expect.objectContaining({
      accountIds: ['a1'],
      hasAttachment: true,
      receivedAfter: null,
      receivedBefore: null,
      folderRole: null,
    }))

    await user.click(screen.getByRole('button', { name: /季度报告/ }))
    expect(onOpenEmail).toHaveBeenCalledWith(email)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('filters type results with cached metadata and never reports a substring false positive', async () => {
    const { client, listEmails, getEmail } = mockClient()
    const real = summary('real', '真实 PDF 邮件')
    const fake = summary('fake', '伪造文件邮件')
    listEmails.mockImplementation(async (query: { attachmentQuery?: string }) => {
      if (query.attachmentQuery === '.pdf') return page([real, fake])
      return page([real, fake])
    })
    getEmail.mockImplementation(async (id: string) => {
      if (id === 'real') return detail([attachment('report.pdf', 'application/pdf')])
      return detail([attachment('report.pdf.txt', 'text/plain')])
    })
    const user = userEvent.setup()
    renderDialog(client)
    expect(await screen.findByText('伪造文件邮件')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'PDF' }))
    await waitFor(() => expect(listEmails).toHaveBeenCalledWith(expect.objectContaining({ attachmentQuery: '.pdf' })))
    await waitFor(() => expect(screen.queryByText('伪造文件邮件')).not.toBeInTheDocument())
    expect(screen.getByText('真实 PDF 邮件')).toBeInTheDocument()
    expect(screen.getByText('匹配附件：report.pdf')).toBeInTheDocument()
  })

  it('combines filename and type filters, shows a real empty state, and resets both filters', async () => {
    const { client, listEmails } = mockClient()
    const email = summary('e1', '季度报告')
    listEmails.mockImplementation(async (query: { attachmentQuery?: string }) => {
      if (query.attachmentQuery) return page([])
      return page([email])
    })
    const user = userEvent.setup()
    renderDialog(client)
    expect(await screen.findByText('季度报告')).toBeInTheDocument()

    const input = screen.getByLabelText('按附件文件名搜索')
    await user.type(input, 'report')
    await waitFor(() => expect(listEmails).toHaveBeenCalledWith(expect.objectContaining({ attachmentQuery: 'report' })), { timeout: 2000 })
    await user.click(screen.getByRole('button', { name: '图片' }))
    await waitFor(() => expect(listEmails).toHaveBeenCalledWith(expect.objectContaining({ attachmentQuery: 'report .png' })), { timeout: 2000 })
    expect(await screen.findByText('没有匹配的附件邮件')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '重置筛选' }))
    await waitFor(() => expect(input).toHaveValue(''))
    expect(screen.getByRole('button', { name: '图片' })).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() => expect(screen.getByText('季度报告')).toBeInTheDocument())
  })

  it('loads the next page with the existing cursor and closes on Escape', async () => {
    const { client, listEmails } = mockClient()
    const firstPage = Array.from({ length: 20 }, (_, index) =>
      summary(`e${index}`, `第一页邮件 ${index}`, `2026-10-18T10:${String(index).padStart(2, '0')}:00.000Z`),
    )
    const second = summary('e21', '第二页邮件', '2026-10-17T10:00:00.000Z')
    listEmails.mockImplementation(async (query: { cursor?: string | null }) => {
      if (query.cursor === 'c2') return page([second])
      return page(firstPage, 'c2')
    })
    const user = userEvent.setup()
    const { onOpenChange } = renderDialog(client)
    expect(await screen.findByText('第一页邮件 0')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '加载更多' }))
    expect(await screen.findByText('第二页邮件')).toBeInTheDocument()
    expect(listEmails).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'c2' }))
    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalled()
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false)
  })

  it('cancels a superseded type query before its next detail request and ignores its stale rows', async () => {
    const { client, listEmails, getEmail } = mockClient()
    const first = summary('first', '第一封')
    const second = summary('second', '第二封')
    const pendingDetail = deferred<EmailDetail>()
    listEmails.mockImplementation(async (query: { attachmentQuery?: string }) => {
      if (query.attachmentQuery === '.pdf') return page([first, second])
      if (query.attachmentQuery) return page([])
      return page([first, second])
    })
    getEmail.mockImplementation((id: string) =>
      id === 'first' ? pendingDetail.promise : Promise.resolve(detail([])),
    )
    const user = userEvent.setup()
    renderDialog(client)
    expect(await screen.findByText('第一封')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'PDF' }))
    await waitFor(() => expect(getEmail).toHaveBeenCalledWith('first'))
    await user.click(screen.getByRole('button', { name: '图片' }))
    await waitFor(() => expect(listEmails).toHaveBeenCalledWith(expect.objectContaining({ attachmentQuery: '.png' })))
    expect(await screen.findByText('没有匹配的附件邮件')).toBeInTheDocument()

    pendingDetail.resolve(detail([attachment('report.pdf', 'application/pdf')]))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(getEmail).not.toHaveBeenCalledWith('second')
    expect(screen.queryByText('第一封')).not.toBeInTheDocument()
  })

  it('cancels pending detail requests and drops their results when the dialog closes', async () => {
    const { client, listEmails, getEmail } = mockClient()
    const first = summary('first', '第一封')
    const second = summary('second', '第二封')
    const pendingDetail = deferred<EmailDetail>()
    listEmails.mockImplementation(async (query: { attachmentQuery?: string }) => {
      if (query.attachmentQuery === '.pdf') return page([first, second])
      return page([])
    })
    getEmail.mockImplementation((id: string) =>
      id === 'first' ? pendingDetail.promise : Promise.resolve(detail([])),
    )
    const user = userEvent.setup()
    const { onOpenChange } = renderDialog(client)
    await screen.findByRole('dialog')

    await user.click(screen.getByRole('button', { name: 'PDF' }))
    await waitFor(() => expect(getEmail).toHaveBeenCalledWith('first'))
    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)

    pendingDetail.resolve(detail([attachment('report.pdf', 'application/pdf')]))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(getEmail).not.toHaveBeenCalledWith('second')
  })
})

describe('AttachmentCenterButton', () => {
  it('is reachable from the title bar and opens the dialog', async () => {
    const { client, listEmails } = mockClient()
    listEmails.mockResolvedValue(page([]))
    const user = userEvent.setup()
    render(withTitleBar(
      <AttachmentCenterButton
        client={client}
        accountIds={['a1']}
        accounts={[{ id: 'a1', displayName: '工作邮箱' }]}
        onOpenEmail={vi.fn()}
      />,
    ))
    const trigger = screen.getByRole('button', { name: '附件中心' })
    await user.click(trigger)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
  })
})
