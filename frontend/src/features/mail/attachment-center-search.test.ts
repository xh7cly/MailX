import { describe, expect, it, vi } from 'vitest'
import type { AttachmentSummary, EmailDetail, EmailPage, EmailSummary, SnippetSegment } from '@/generated/accounts'
import type { AttachmentCenterSearchClient } from './attachment-center'
import {
  ATTACHMENT_CENTER_PAGE_SIZE,
  AttachmentCenterSearch,
  attachmentExtensionsForType,
  attachmentMatchesType,
  buildAttachmentCenterQuery,
} from './attachment-center-search'

function summary(id: string, receivedAt: string, overrides: Partial<EmailSummary> = {}): EmailSummary {
  return {
    id,
    accountId: 'a1',
    folderId: 'INBOX',
    subject: `Subject ${id}`,
    from: { name: `Sender ${id}`, address: `${id}@example.test` },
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
    matchSnippet: null as SnippetSegment[] | null,
    senderGroup: null,
    categoryGroup: null,
    ...overrides,
  } as unknown as EmailSummary
}

function attachment(filename: string, mimeType: string, isInline = false): AttachmentSummary {
  return { id: filename, filename, mimeType, size: 1024, isInline }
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

function mockClient() {
  const listEmails = vi.fn()
  const getEmail = vi.fn()
  const client = { listEmails, getEmail } as unknown as AttachmentCenterSearchClient
  return { client, listEmails, getEmail }
}

describe('attachment center query semantics', () => {
  it('reuses has:attachment and filename: over all locally indexed accounts without a Now date window', () => {
    const query = buildAttachmentCenterQuery({ accountIds: ['a1', 'a2'], filename: 'report', extension: 'pdf' })
    expect(query.hasAttachment).toBe(true)
    expect(query.attachmentQuery).toBe('report .pdf')
    expect(query.accountIds).toEqual(['a1', 'a2'])
    expect(query.text).toBeNull()
    expect(query.folderId).toBeNull()
    expect(query.folderRole).toBeNull()
    expect(query.receivedAfter).toBeNull()
    expect(query.receivedBefore).toBeNull()
    expect(query.archive).toBe('include')
    expect(query.snooze).toBe('include')
    expect(query.setAside).toBe('include')
    expect(query.blocked).toBe('exclude')
    expect(query.excludeFolderRoles).toEqual(['junk', 'trash'])
    expect(query.groupSenders).toBe(false)
    expect(query.groupConversations).toBe(false)
  })

  it('omits the filename term when no filename or extension is entered', () => {
    const query = buildAttachmentCenterQuery({ accountIds: null })
    expect(query.hasAttachment).toBe(true)
    expect(query.attachmentQuery).toBeUndefined()
    expect(query.accountIds).toBeNull()
  })

  it('classifies cached attachment metadata without trusting a filename substring', () => {
    expect(attachmentMatchesType({ filename: 'report.pdf', mimeType: 'application/pdf' }, 'pdf')).toBe(true)
    expect(attachmentMatchesType({ filename: 'report.pdf.txt', mimeType: 'text/plain' }, 'pdf')).toBe(false)
    expect(attachmentMatchesType({ filename: 'photo.jpg', mimeType: 'image/jpeg' }, 'image')).toBe(true)
    expect(attachmentMatchesType({ filename: 'sheet.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, 'spreadsheet')).toBe(true)
    expect(attachmentMatchesType({ filename: 'deck.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }, 'document')).toBe(true)
    expect(attachmentMatchesType({ filename: 'bundle.tar.gz', mimeType: 'application/gzip' }, 'archive')).toBe(true)
    expect(attachmentExtensionsForType('pdf')).toEqual(['pdf'])
  })
})

describe('AttachmentCenterSearch', () => {
  it('lists attachment emails directly without fetching bodies or details', async () => {
    const { client, listEmails, getEmail } = mockClient()
    listEmails.mockResolvedValueOnce(page([summary('e1', '2026-10-18T10:00:00.000Z')]))
    const search = new AttachmentCenterSearch(client, { accountIds: ['a1'], filename: '', typeFilter: null })
    const result = await search.loadMore()
    expect(result.rows.map((row) => row.email.id)).toEqual(['e1'])
    expect(result.rows[0]?.matchedAttachments).toBeNull()
    expect(result.hasMore).toBe(false)
    expect(listEmails).toHaveBeenCalledWith(expect.objectContaining({
      accountIds: ['a1'],
      hasAttachment: true,
      receivedAfter: null,
      receivedBefore: null,
    }))
    expect(getEmail).not.toHaveBeenCalled()
  })

  it('filters out a false-positive filename and shows only attachments matching the selected type', async () => {
    const { client, listEmails, getEmail } = mockClient()
    const realPdf = summary('real', '2026-10-18T10:00:00.000Z')
    const fakePdf = summary('fake', '2026-10-18T09:00:00.000Z')
    listEmails.mockResolvedValueOnce(page([realPdf, fakePdf]))
    getEmail.mockImplementation(async (id: string) => {
      if (id === 'real') return detail([attachment('report.pdf', 'application/pdf'), attachment('logo.png', 'image/png', true)])
      return detail([attachment('report.pdf.txt', 'text/plain')])
    })
    const search = new AttachmentCenterSearch(client, { accountIds: null, filename: '', typeFilter: 'pdf' })
    const result = await search.loadMore()
    expect(result.rows.map((row) => row.email.id)).toEqual(['real'])
    expect(result.rows[0]?.matchedAttachments?.map((item) => item.filename)).toEqual(['report.pdf'])
    expect(result.hasMore).toBe(false)
    expect(listEmails).toHaveBeenCalledWith(expect.objectContaining({ attachmentQuery: '.pdf' }))
  })

  it('merges extension streams in newest-first order across pages', async () => {
    const { client, listEmails, getEmail } = mockClient()
    const xls = summary('xls', '2026-10-18T09:00:00.000Z')
    const csv = summary('csv', '2026-10-18T11:00:00.000Z')
    listEmails.mockImplementation(async (query: { attachmentQuery?: string }) => {
      if (query.attachmentQuery === '.csv') return page([csv])
      if (query.attachmentQuery === '.xls') return page([xls])
      return page([])
    })
    getEmail.mockImplementation(async (id: string) => {
      if (id === 'csv') return detail([attachment('export.csv', 'text/csv')])
      return detail([attachment('sheet.xls', 'application/vnd.ms-excel')])
    })
    const search = new AttachmentCenterSearch(client, { accountIds: ['a1'], filename: '', typeFilter: 'spreadsheet' })
    const result = await search.loadMore()
    expect(result.rows.map((row) => row.email.id)).toEqual(['csv', 'xls'])
    expect(result.hasMore).toBe(false)
    expect(listEmails).toHaveBeenCalledTimes(attachmentExtensionsForType('spreadsheet').length)
  })

  it('follows the existing cursor, deduplicates rows, and reports hasMore honestly', async () => {
    const { client, listEmails } = mockClient()
    const e1 = summary('e1', '2026-10-18T12:00:00.000Z')
    const e2 = summary('e2', '2026-10-18T11:00:00.000Z')
    const e3 = summary('e3', '2026-10-18T10:00:00.000Z')
    listEmails
      .mockResolvedValueOnce(page([e1, e2], 'cursor-2'))
      .mockResolvedValueOnce(page([e2, e3]))
    const search = new AttachmentCenterSearch(client, {
      accountIds: ['a1'],
      filename: 'report',
      typeFilter: null,
      pageSize: 1,
    })
    const first = await search.loadMore()
    expect(first.rows.map((row) => row.email.id)).toEqual(['e1'])
    expect(first.hasMore).toBe(true)
    const second = await search.loadMore()
    expect(second.rows.map((row) => row.email.id)).toEqual(['e2'])
    expect(second.hasMore).toBe(true)
    const third = await search.loadMore()
    expect(third.rows.map((row) => row.email.id)).toEqual(['e3'])
    expect(third.hasMore).toBe(false)
    expect(listEmails).toHaveBeenNthCalledWith(2, expect.objectContaining({ cursor: 'cursor-2' }))
  })

  it('returns an empty page with no more results when nothing matches', async () => {
    const { client, listEmails, getEmail } = mockClient()
    listEmails.mockResolvedValue(page([]))
    getEmail.mockResolvedValue(detail([]))
    const search = new AttachmentCenterSearch(client, { accountIds: ['a1'], filename: '', typeFilter: 'archive' })
    const result = await search.loadMore()
    expect(result.rows).toEqual([])
    expect(result.hasMore).toBe(false)
    expect(ATTACHMENT_CENTER_PAGE_SIZE).toBe(20)
  })
})

it('requires filename and type on the same attachment, not two files on one email', async () => {
  const { client, listEmails, getEmail } = mockClient()
  listEmails.mockResolvedValueOnce(page([summary('mixed', '2026-10-18T10:00:00.000Z')]))
  getEmail.mockResolvedValueOnce(detail([
    attachment('报价.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    attachment('合同.pdf', 'application/pdf'),
  ]))
  const search = new AttachmentCenterSearch(client, { accountIds: null, filename: '报价', typeFilter: 'pdf' })
  expect((await search.loadMore()).rows).toEqual([])
})

it('shows only attachments that match both the filename search and the type filter', async () => {
  const { client, listEmails, getEmail } = mockClient()
  listEmails.mockResolvedValueOnce(page([summary('mixed', '2026-10-18T10:00:00.000Z')]))
  getEmail.mockResolvedValueOnce(detail([
    attachment('报价.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    attachment('合同.pdf', 'application/pdf'),
    attachment('2026 报价.PDF', 'application/pdf'),
  ]))
  const search = new AttachmentCenterSearch(client, { accountIds: null, filename: '报价', typeFilter: 'pdf' })
  const result = await search.loadMore()
  expect(result.rows.map((row) => row.email.id)).toEqual(['mixed'])
  expect(result.rows[0]?.matchedAttachments?.map((item) => item.filename)).toEqual(['2026 报价.PDF'])
})

it('matches multi-word and quoted filename terms on the same attachment, ignoring case', async () => {
  const { client, listEmails, getEmail } = mockClient()
  listEmails.mockResolvedValueOnce(page([summary('mixed', '2026-10-18T10:00:00.000Z')]))
  getEmail.mockResolvedValueOnce(detail([
    attachment('Q3 报价 单.PDF', 'application/pdf'),
    attachment('其他 报价.pdf', 'application/pdf'),
    attachment('Q3 报价.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
  ]))
  const search = new AttachmentCenterSearch(client, { accountIds: null, filename: '"q3 报价"', typeFilter: 'pdf' })
  const result = await search.loadMore()
  expect(result.rows[0]?.matchedAttachments?.map((item) => item.filename)).toEqual(['Q3 报价 单.PDF'])
})
