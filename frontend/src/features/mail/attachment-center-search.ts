import type { AttachmentSummary, EmailListQuery, EmailSummary } from '@/generated/accounts'
import type { MailxClient } from '@/lib/mailx-client'
import { classifyAttachmentVisual } from './attachment-format'
import { emailQuery } from './format'
import { STARRED_EXCLUDED_ROLES } from './mailbox'

export type AttachmentTypeFilter = 'pdf' | 'spreadsheet' | 'document' | 'image' | 'archive'

export const ATTACHMENT_TYPE_FILTERS: readonly AttachmentTypeFilter[] = [
  'pdf',
  'spreadsheet',
  'document',
  'image',
  'archive',
]

/**
 * Extensions pre-filtered through the existing `attachmentQuery` search field
 * (same as `filename:` in global search). The returned rows are still verified
 * against the cached attachment metadata before they are shown, so a substring
 * hit such as `report.pdf.txt` can never be reported as a PDF.
 */
const TYPE_EXTENSIONS: Record<AttachmentTypeFilter, readonly string[]> = {
  pdf: ['pdf'],
  spreadsheet: ['xls', 'xlsx', 'csv', 'ods', 'numbers', 'tsv'],
  document: ['doc', 'docx', 'rtf', 'odt', 'pages', 'ppt', 'pptx', 'odp', 'key'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'tif', 'tiff', 'svg', 'heic', 'heif', 'tga', 'qoi'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'],
}

const VISUAL_KINDS: Record<AttachmentTypeFilter, readonly ReturnType<typeof classifyAttachmentVisual>['kind'][]> = {
  pdf: ['pdf'],
  spreadsheet: ['spreadsheet'],
  document: ['document', 'presentation'],
  image: ['image'],
  archive: ['archive'],
}

export function attachmentExtensionsForType(filter: AttachmentTypeFilter): readonly string[] {
  return TYPE_EXTENSIONS[filter]
}

export function attachmentMatchesType(
  attachment: Pick<AttachmentSummary, 'filename' | 'mimeType'>,
  filter: AttachmentTypeFilter,
): boolean {
  return VISUAL_KINDS[filter].includes(classifyAttachmentVisual(attachment).kind)
}

function foldWidth(text: string): string {
  return text.replace(/[\uFF01-\uFF5E\u3000]/g, (char) => {
    if (char === '\u3000') return ' '
    return String.fromCharCode(char.charCodeAt(0) - 0xFEE0)
  })
}

/**
 * Mirrors the search-index query parser for filename terms: whitespace splits
 * terms, double quotes group a phrase, and matching is case-insensitive.
 */
function parseFilenameTerms(filename: string): string[] {
  const text = filename.trim()
  if (!text) return []
  const folded = foldWidth(text)
  const terms: string[] = []
  let current = ''
  let quoted = false
  const flush = () => {
    const term = current.trim()
    if (term) terms.push(term.toLowerCase())
    current = ''
  }
  for (const char of folded) {
    if (char === '"') {
      flush()
      quoted = !quoted
    } else if (/\s/.test(char) && !quoted) {
      flush()
    } else {
      current += char
    }
  }
  flush()
  return terms
}

function attachmentMatchesFilename(filename: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return true
  const name = foldWidth(filename).toLowerCase()
  return terms.every((term) => name.includes(term))
}

export const ATTACHMENT_CENTER_PAGE_SIZE = 20
const MAX_VERIFIED_PER_LOAD = 160

export type AttachmentCenterQueryOptions = {
  accountIds: string[] | null
  filename?: string
  extension?: string
  limit?: number
  cursor?: string | null
}

/**
 * Builds the `has:attachment` + optional `filename:` query used by global search,
 * scoped to all accounts in the active profile and not to Now's recent window.
 */
export function buildAttachmentCenterQuery({
  accountIds,
  filename = '',
  extension,
  limit = ATTACHMENT_CENTER_PAGE_SIZE,
  cursor = null,
}: AttachmentCenterQueryOptions): EmailListQuery {
  const term = [filename.trim(), extension ? `.${extension}` : ''].filter(Boolean).join(' ')
  return emailQuery({
    accountIds,
    archive: 'include',
    snooze: 'include',
    setAside: 'include',
    blocked: 'exclude',
    excludeFolderRoles: STARRED_EXCLUDED_ROLES,
    hasAttachment: true,
    ...(term ? { attachmentQuery: term } : {}),
    groupSenders: false,
    groupConversations: false,
    limit,
    cursor,
  })
}

type SearchClient = Pick<MailxClient, 'listEmails' | 'getEmail'>

type Stream = {
  extension?: string
  items: EmailSummary[]
  cursor: string | null
  started: boolean
  done: boolean
  loading: boolean
}

export type AttachmentCenterRow = {
  email: EmailSummary
  /** Non-inline attachments matching the active type filter; null without a type filter. */
  matchedAttachments: AttachmentSummary[] | null
}

export type AttachmentCenterPageResult = {
  rows: AttachmentCenterRow[]
  hasMore: boolean
}

function compareEmail(a: EmailSummary, b: EmailSummary): number {
  const time = b.receivedAt.localeCompare(a.receivedAt)
  return time !== 0 ? time : b.id.localeCompare(a.id)
}

/**
 * Merges one or more filename-indexed search streams (one per extension for a
 * type filter) into a single newest-first email list. Only local data is read:
 * `listEmails` searches the same local index as global search and `getEmail`
 * reads cached attachment metadata without downloading bodies.
 */
export class AttachmentCenterSearch {
  private readonly client: SearchClient
  private readonly options: {
    accountIds: string[] | null
    filename: string
    typeFilter: AttachmentTypeFilter | null
    pageSize?: number
    streamLimit?: number
    maxVerified?: number
  }
  private readonly streams: Stream[]
  private readonly streamLimit: number
  private readonly seen = new Set<string>()
  private readonly details = new Map<string, AttachmentSummary[] | null>()
  private cancelled = false

  constructor(
    client: SearchClient,
    options: {
      accountIds: string[] | null
      filename: string
      typeFilter: AttachmentTypeFilter | null
      pageSize?: number
      streamLimit?: number
      maxVerified?: number
    },
  ) {
    this.client = client
    this.options = options
    const extensions = options.typeFilter ? attachmentExtensionsForType(options.typeFilter) : [undefined]
    this.streamLimit = options.streamLimit ?? options.pageSize ?? ATTACHMENT_CENTER_PAGE_SIZE
    this.streams = extensions.map((extension) => ({
      ...(extension ? { extension } : {}),
      items: [],
      cursor: null,
      started: false,
      done: false,
      loading: false,
    }))
  }

  private async fetchMore(stream: Stream): Promise<void> {
    if (this.cancelled || stream.loading || stream.done) return
    if (stream.started && stream.cursor === null) {
      stream.done = true
      return
    }
    stream.loading = true
    try {
      const page = await this.client.listEmails(buildAttachmentCenterQuery({
        accountIds: this.options.accountIds,
        filename: this.options.filename,
        ...(stream.extension ? { extension: stream.extension } : {}),
        limit: this.streamLimit,
        cursor: stream.cursor,
      }))
      if (this.cancelled) return
      stream.started = true
      stream.cursor = page.nextCursor
      for (const item of page.items) {
        if (item.senderGroup || item.categoryGroup) continue
        stream.items.push(item)
      }
      if (page.nextCursor === null || page.items.length === 0) {
        stream.cursor = null
        stream.done = true
      }
    } finally {
      stream.loading = false
    }
  }

  private async fillEmptyStreams(): Promise<void> {
    if (this.cancelled) return
    await Promise.all(
      this.streams
        .filter((stream) => stream.items.length === 0 && !stream.loading && !stream.done)
        .map((stream) => this.fetchMore(stream)),
    )
  }

  private async attachmentsFor(emailId: string): Promise<AttachmentSummary[] | null> {
    if (this.cancelled) return null
    if (this.details.has(emailId)) return this.details.get(emailId) ?? null
    try {
      const detail = await this.client.getEmail(emailId)
      if (this.cancelled) return null
      const attachments = detail.attachments.filter((attachment) => !attachment.isInline)
      this.details.set(emailId, attachments)
      return attachments
    } catch {
      this.details.set(emailId, null)
      return null
    }
  }

  /** Stops further pages and detail reads; in-flight reads are ignored. */
  cancel(): void {
    this.cancelled = true
  }

  async loadMore(): Promise<AttachmentCenterPageResult> {
    if (this.cancelled) return { rows: [], hasMore: false }
    const { typeFilter, pageSize = ATTACHMENT_CENTER_PAGE_SIZE, maxVerified = MAX_VERIFIED_PER_LOAD } = this.options
    const filenameTerms = parseFilenameTerms(this.options.filename)
    const rows: AttachmentCenterRow[] = []
    let verified = 0

    while (!this.cancelled && rows.length < pageSize && verified < maxVerified) {
      await this.fillEmptyStreams()
      if (this.cancelled) break
      let best: Stream | null = null
      for (const stream of this.streams) {
        if (stream.items.length === 0) continue
        if (!best || compareEmail(stream.items[0], best.items[0]) < 0) best = stream
      }
      if (!best) break
      const email = best.items.shift()!
      if (this.seen.has(email.id)) continue
      this.seen.add(email.id)

      if (!typeFilter) {
        rows.push({ email, matchedAttachments: null })
        continue
      }
      verified += 1
      const attachments = await this.attachmentsFor(email.id)
      if (this.cancelled) break
      if (!attachments || attachments.length === 0) continue
      const matchedAttachments = attachments.filter(
        (attachment) =>
          attachmentMatchesType(attachment, typeFilter) &&
          attachmentMatchesFilename(attachment.filename, filenameTerms),
      )
      if (matchedAttachments.length === 0) continue
      rows.push({ email, matchedAttachments })
    }

    const hasMore = !this.cancelled && this.streams.some((stream) => stream.items.length > 0 || !stream.done)
    return { rows, hasMore }
  }
}
