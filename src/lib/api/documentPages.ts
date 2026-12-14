// A borrower document's saved text (step 7; 20270323000000_document_pages.sql):
// each document is read once, and both AI tools work from what was saved. A
// PDF's own text is read here in the browser with no AI; a page that is a
// picture is copied out once by the assistant. Social Security numbers are
// taken out before anything is saved.
import type { PageLine, PageSource } from '@/lib/documents/pageLines'
import type { ReadPage } from '@/lib/documents/pdfText'
import { redactLines } from '../../../supabase/functions/assistant/documentText'
import { invokeAssistant } from './assistant'
import { db, unwrap } from './client'
import { downloadDocument } from './documents'

/** Scanned pages read without asking first. Past it, the person sees how many there are. */
const ASK_OVER = 15
const AT_ONCE = 3

export interface ReadProgress {
  /** Called as scanned pages are read. */
  onPage?: (done: number, total: number) => void
  /** Asked before reading a lot of scanned pages. False stops. */
  confirmScans?: (pages: number, fileName: string) => Promise<boolean>
}

interface DocRow {
  id: string
  file_name: string
  storage_path: string
  content_type: string | null
}

/**
 * Makes sure a document's text is saved, reading only what isn't yet. Pages
 * already saved are never read again, so trying again after a problem carries
 * on. Does nothing until the document pages script has run.
 */
export async function ensureDocumentText(documentId: string, { onPage, confirmScans }: ReadProgress = {}): Promise<void> {
  const saved = await db().from('document_pages').select('page, source').eq('document_id', documentId)
  if (saved.error) return
  let pages = saved.data as { page: number; source: PageSource }[]
  if (pages.length && !pages.some((p) => p.source === 'unread')) return

  const doc = unwrap<DocRow>(await db().from('loan_documents').select('id, file_name, storage_path, content_type').eq('id', documentId).single())
  const isPdf = doc.content_type === 'application/pdf'
  if (!isPdf && doc.content_type !== 'image/jpeg' && doc.content_type !== 'image/png') throw new Error(`The assistant reads PDFs, JPGs and PNGs. Save ${doc.file_name} as one of those and upload it again.`)
  const file = await downloadDocument({ storagePath: doc.storage_path })
  const { openPdf, pageImage, photoImage, readDocumentPages } = await import('@/lib/documents/pdfText')

  if (!pages.length) {
    const read: ReadPage[] = isPdf ? await readDocumentPages(await file.arrayBuffer()) : [{ page: 1, source: 'unread', lines: [] }]
    const rows = read.map((p) => ({ document_id: documentId, page: p.page, source: p.source, lines: redactLines(p.lines) }))
    for (let i = 0; i < rows.length; i += 50) {
      const { error } = await db().from('document_pages').upsert(rows.slice(i, i + 50), { onConflict: 'document_id,page', ignoreDuplicates: true })
      if (error) throw new Error(`Could not save the document's text: ${error.message}`)
    }
    pages = rows
  }

  const waiting = pages.filter((p) => p.source === 'unread').map((p) => p.page).sort((a, b) => a - b)
  if (!waiting.length) return
  if (waiting.length > ASK_OVER && confirmScans && !(await confirmScans(waiting.length, doc.file_name))) throw new Error('Nothing was read.')
  const pdf = isPdf ? await openPdf(await file.arrayBuffer()) : null
  let done = 0
  const next = [...waiting]
  const reader = async () => {
    for (let page = next.shift(); page !== undefined; page = next.shift()) {
      onPage?.(done + 1, waiting.length)
      const image = pdf ? await pageImage(pdf, page) : await photoImage(file)
      await invokeAssistant({ task: 'document_page_read', documentId, page, image }, `The assistant could not read page ${page} of ${doc.file_name}.`)
      done++
    }
  }
  // One problem stops the others after the page they're on; what they read stays saved.
  const results = await Promise.allSettled(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, () => reader().catch((e) => ((next.length = 0), Promise.reject(e)))))
  await pdf?.destroy()
  const failed = results.find((r) => r.status === 'rejected')
  if (failed) throw failed.reason
}

/** One saved page, or null when it isn't saved. */
export async function fetchDocumentPage(documentId: string, page: number): Promise<{ source: PageSource; lines: PageLine[] } | null> {
  const { data, error } = await db().from('document_pages').select('source, lines').eq('document_id', documentId).eq('page', page).maybeSingle()
  return error ? null : (data as { source: PageSource; lines: PageLine[] } | null)
}
