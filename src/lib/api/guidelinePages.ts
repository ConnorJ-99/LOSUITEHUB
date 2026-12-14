// A lender guide's saved pages (Scenario Desk step 1): each page's text with
// where every line sits. Text comes from the PDF in the browser (no AI); pages
// that are pictures are read once by the assistant and saved. Admins only
// (the database decides); everyone in the company can read them.
import { useQuery } from '@tanstack/react-query'
import type { PageLine, PageSource } from '@/lib/documents/pageLines'
import type { ReadPage } from '@/lib/documents/pdfText'
import { passagesForPages } from '@/lib/products/passages'
import { invokeAssistant } from './assistant'
import { db, queryClient, unwrap } from './client'
import { toGuidelineDocument, type GuidelineDocument, type GuidelineDocumentRow } from './products'

export type ReadStatus = 'not_read' | 'needs_scan' | 'read'

/** Whether the guideline pages script has run. Until it has, uploads work as before, without saved places. */
export async function guidelinePagesReady(): Promise<boolean> {
  return !(await db().from('guideline_pages').select('id').limit(1)).error
}

/** The stored PDF, kept for a while so the next citation in it opens at once. */
export function guidePdf(storagePath: string): Promise<Blob> {
  return queryClient.fetchQuery({
    queryKey: ['guidePdf', storagePath],
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await db().storage.from('guideline-files').download(storagePath)
      if (error || !data) throw new Error(`Could not open the PDF: ${error?.message ?? 'the file is missing'}.`)
      return data
    },
  })
}

/** Sets the guide's reading status from its saved pages. */
async function updateReadStatus(documentId: string): Promise<ReadStatus> {
  const waiting = await db().from('guideline_pages').select('id', { count: 'exact', head: true }).eq('document_id', documentId).eq('source', 'unread')
  if (waiting.error) throw new Error(waiting.error.message)
  const status: ReadStatus = waiting.count ? 'needs_scan' : 'read'
  if (!unwrap<{ id: string }[]>(await db().from('guideline_documents').update({ read_status: status }).eq('id', documentId).select('id')).length) throw new Error('Only owners and admins can change documents.')
  return status
}

/** Saves a guide's pages. A page already saved (a scan the AI has read) is never replaced. */
export async function saveGuidelinePages(organizationId: string, documentId: string, pages: ReadPage[]): Promise<ReadStatus> {
  for (let i = 0; i < pages.length; i += 50) {
    const { error } = await db()
      .from('guideline_pages')
      .upsert(
        pages.slice(i, i + 50).map((p) => ({ organization_id: organizationId, document_id: documentId, page: p.page, source: p.source, lines: p.lines })),
        { onConflict: 'document_id,page', ignoreDuplicates: true },
      )
    if (error) throw new Error(error.message)
  }
  return updateReadStatus(documentId)
}

/** Reads the pages of a guide uploaded before places were saved, from its stored PDF. No AI; its passages stay as they are. */
export async function rereadGuide(organizationId: string, d: { id: string; storagePath: string | null }): Promise<ReadStatus> {
  if (!d.storagePath) throw new Error('This document has no stored PDF.')
  const { readPdfPages } = await import('@/lib/documents/pdfText')
  return saveGuidelinePages(organizationId, d.id, await readPdfPages(await (await guidePdf(d.storagePath)).arrayBuffer()))
}

/** A page with less of its own text than this is a picture with a stamp or page number on it. */
const STAMP = 40

/** Makes the pages read from scans searchable: passages for each one that has none yet. */
async function addScanPassages(organizationId: string, documentId: string) {
  const scans = unwrap<{ page: number; lines: PageLine[] }[]>(await db().from('guideline_pages').select('page, lines').eq('document_id', documentId).eq('source', 'scan').order('page'))
  if (!scans.length) return
  const have = unwrap<{ id: string; page: number; body: string }[]>(
    await db()
      .from('guideline_passages')
      .select('id, page, body')
      .eq('document_id', documentId)
      .in(
        'page',
        scans.map((s) => s.page),
      ),
  )
  const characters = (page: number) => have.filter((p) => p.page === page).reduce((n, p) => n + p.body.length, 0)
  const missing = scans.filter((s) => characters(s.page) < STAMP)
  if (!missing.length) return
  const stamps = have.filter((p) => missing.some((m) => m.page === p.page)).map((p) => p.id)
  if (stamps.length) unwrap(await db().from('guideline_passages').delete().in('id', stamps).select('id'))
  const last = unwrap<{ position: number }[]>(await db().from('guideline_passages').select('position').eq('document_id', documentId).order('position', { ascending: false }).limit(1))
  const passages = passagesForPages(
    missing.map((m) => ({ page: m.page, lines: m.lines.map((l) => l[0]) })),
    (last[0]?.position ?? -1) + 1,
  )
  for (let i = 0; i < passages.length; i += 500)
    unwrap(
      await db()
        .from('guideline_passages')
        .insert(passages.slice(i, i + 500).map((p) => ({ organization_id: organizationId, document_id: documentId, position: p.position, page: p.page, section_number: p.sectionNumber, heading: p.heading, body: p.body })))
        .select('id'),
    )
}

/**
 * Has the assistant read each page that's a picture, once. Stops at the first
 * problem; pages already read stay saved, so trying again carries on from there.
 */
export async function readScannedPages(organizationId: string, d: { id: string; storagePath: string | null }, onPage?: (done: number, total: number) => void): Promise<number> {
  if (!d.storagePath) throw new Error('This document has no stored PDF.')
  const waiting = unwrap<{ page: number }[]>(await db().from('guideline_pages').select('page').eq('document_id', d.id).eq('source', 'unread').order('page'))
  let done = 0
  try {
    if (waiting.length) {
      const { openPdf, pageImage } = await import('@/lib/documents/pdfText')
      const pdf = await openPdf(await (await guidePdf(d.storagePath)).arrayBuffer())
      try {
        for (const { page } of waiting) {
          onPage?.(done + 1, waiting.length)
          await invokeAssistant({ task: 'guideline_page_read', documentId: d.id, page, image: await pageImage(pdf, page) }, 'The assistant could not read that page.')
          done++
        }
      } finally {
        await pdf.destroy()
      }
    }
  } finally {
    await addScanPassages(organizationId, d.id)
    await updateReadStatus(d.id)
  }
  return done
}

/** A guide with what its viewer shows around it. */
export interface GuideDetail extends GuidelineDocument {
  lenderName: string
  programs: string[]
  /** What replaced it, when that's on file. */
  replacement: { title: string; storagePath: string | null; effectiveDate: string | null } | null
}

/** The guide stored at this path (how a citation points to it). */
export function useGuide(storagePath: string) {
  return useQuery({
    queryKey: ['guide', storagePath],
    queryFn: async (): Promise<GuideDetail> => {
      const row = unwrap<(GuidelineDocumentRow & { lender: { name: string } | null; guideline_document_programs: { program: { name: string } | null }[] }) | null>(
        await db().from('guideline_documents').select('*, lender:lenders(name), guideline_document_programs(program:programs(name))').eq('storage_path', storagePath).maybeSingle(),
      )
      if (!row) throw new Error('This guide is no longer on file.')
      const next = row.superseded_by
        ? unwrap<{ title: string; storage_path: string | null; effective_date: string | null } | null>(await db().from('guideline_documents').select('title, storage_path, effective_date').eq('id', row.superseded_by).maybeSingle())
        : null
      return {
        ...toGuidelineDocument(row),
        lenderName: row.lender?.name ?? 'Unknown lender',
        programs: row.guideline_document_programs.flatMap((l) => (l.program ? [l.program.name] : [])),
        replacement: next && { title: next.title, storagePath: next.storage_path, effectiveDate: next.effective_date },
      }
    },
  })
}

/** One saved page, or null when it isn't saved (before the script, or a guide not re-read yet). */
export async function fetchGuidePage(documentId: string, page: number): Promise<{ source: PageSource; lines: PageLine[] } | null> {
  const { data, error } = await db().from('guideline_pages').select('source, lines').eq('document_id', documentId).eq('page', page).maybeSingle()
  return error ? null : (data as { source: PageSource; lines: PageLine[] } | null)
}
