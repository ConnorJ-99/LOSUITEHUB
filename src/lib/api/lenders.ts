import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/lib/auth/context'
import { readPdfPages, sha256Hex, type ReadPage } from '@/lib/documents/pdfText'
import { todayIso } from '@/lib/dates'
import { startsLater } from '@/lib/products/guideVersions'
import { guessDocument, matchPrograms, type DocGuess } from '@/lib/products/docGuess'
import type { LenderLoan } from '@/lib/products/lenderSummary'
import type { LenderClause } from '@/lib/loans/mortgagee'
import type { ExistingLender, LenderCsvContact, LenderCsvFields, LenderCsvRow, LenderUpdate } from '@/lib/products/lenderCsv'
import { normalizeUrl } from '@/lib/quicklinks/links'
import { splitIntoPassages, type ExtractedPassage } from '@/lib/products/passages'
import { termMonths, type DocType, type Feature, type LenderChannel, type LenderStatus, type Lien, type MatrixPurpose, type ProductFamily, type ProgramTerm } from '@/lib/products/taxonomy'
import { guidelinePagesReady, saveGuidelinePages, type ReadStatus } from './guidelinePages'
import { toGuidelineDocument, type GuidelineDocument, type GuidelineDocumentRow } from './products'
import { db, keys, unwrap } from './client'

// ---------------------------------------------------------------------------
// Lenders
// ---------------------------------------------------------------------------

export interface Lender {
  id: string
  name: string
  shortName: string | null
  status: LenderStatus
  channel: LenderChannel
  aeName: string | null
  aePhone: string | null
  aeEmail: string | null
  portalUrl: string | null
  compNotes: string | null
  /** The lender's mortgagee clause (Smart Fees script); shown on its estimates. */
  mortgageeClause: string | null
  /** The structured mortgagee clause; undefined until the partner requests script has run. */
  clause?: LenderClauseFields
  /** NMLS #, website, broker ID, portal username, AE covers; undefined until the lender details script has run. */
  details?: LenderDetails
  /** Logo for Quick Links: a file in the logos bucket or a pasted https:// address. */
  logoPath: string | null
  /** Shown on Quick Links; undefined until the quick links script has run. */
  showInQuickLinks?: boolean
  states: string[] | null
  notes: string | null
  programs: { id: string; name: string; family: ProductFamily; lien: Lien; docTypes: DocType[]; features: Feature[]; active: boolean; lastVerifiedOn: string | null }[]
  documentCount: number
}

interface LenderRow {
  id: string
  name: string
  short_name: string | null
  status: LenderStatus
  channel: LenderChannel
  ae_name: string | null
  ae_phone: string | null
  ae_email: string | null
  portal_url: string | null
  comp_notes: string | null
  mortgagee_clause?: string | null
  clause_name?: string | null
  clause_address_line1?: string | null
  clause_address_line2?: string | null
  clause_city?: string | null
  clause_state?: string | null
  clause_zip?: string | null
  insurance_email?: string | null
  insurance_fax?: string | null
  clause_notes?: string | null
  nmls?: string | null
  website?: string | null
  broker_id?: string | null
  portal_username?: string | null
  ae_covers?: string | null
  logo_path: string | null
  show_in_quick_links?: boolean
  states: string[] | null
  notes: string | null
  programs: { id: string; name: string; product_family: ProductFamily; lien: Lien; doc_types: DocType[]; features: Feature[]; active: boolean; last_verified_on: string | null }[]
  guideline_documents: { count: number }[]
}

export interface LenderDetails {
  nmls: string | null
  website: string | null
  brokerId: string | null
  portalUsername: string | null
  aeCovers: string | null
}

const toDetails = (r: LenderRow): LenderDetails | undefined =>
  r.nmls === undefined ? undefined : { nmls: r.nmls ?? null, website: r.website ?? null, brokerId: r.broker_id ?? null, portalUsername: r.portal_username ?? null, aeCovers: r.ae_covers ?? null }

const detailsRow = (d: LenderDetails) => ({
  nmls: d.nmls?.replace(/\D/g, '') || null,
  website: d.website?.trim() || null,
  broker_id: d.brokerId?.trim() || null,
  portal_username: d.portalUsername?.trim() || null,
  ae_covers: d.aeCovers?.trim() || null,
})

/** The clause fields a lender carries (for a loan's mortgagee clause). */
export type LenderClauseFields = Omit<LenderClause, 'lenderId' | 'lenderName' | 'legacy'>

function toClause(r: LenderRow): LenderClauseFields | undefined {
  if (r.clause_name === undefined) return undefined
  return {
    clauseName: r.clause_name ?? null,
    addressLine1: r.clause_address_line1 ?? null,
    addressLine2: r.clause_address_line2 ?? null,
    city: r.clause_city ?? null,
    state: r.clause_state ?? null,
    zip: r.clause_zip ?? null,
    insuranceEmail: r.insurance_email ?? null,
    insuranceFax: r.insurance_fax ?? null,
    notes: r.clause_notes ?? null,
  }
}

const clauseRow = (c: LenderClauseFields) => ({
  clause_name: c.clauseName?.trim() || null,
  clause_address_line1: c.addressLine1?.trim() || null,
  clause_address_line2: c.addressLine2?.trim() || null,
  clause_city: c.city?.trim() || null,
  clause_state: c.state?.trim().toUpperCase() || null,
  clause_zip: c.zip?.trim() || null,
  insurance_email: c.insuranceEmail?.trim().toLowerCase() || null,
  insurance_fax: c.insuranceFax?.trim() || null,
  clause_notes: c.notes?.trim() || null,
})

/** A lender as a clause (for mortgageeClause()). */
export const lenderClause = (l: Pick<Lender, 'id' | 'name' | 'mortgageeClause' | 'clause'>): LenderClause => ({
  lenderId: l.id,
  lenderName: l.name,
  ...(l.clause ?? { clauseName: null, addressLine1: null, addressLine2: null, city: null, state: null, zip: null, insuranceEmail: null, insuranceFax: null, notes: null }),
  legacy: l.mortgageeClause,
})

/**
 * Lenders → Import lenders CSV: every lender with the columns the CSV fills
 * and its contacts. `ready` is false until the lender details script has run.
 */
export async function fetchLendersForImport(): Promise<{ ready: boolean; lenders: ExistingLender[] }> {
  const [rows, contacts] = await Promise.all([
    db().from('lenders').select('*').order('name'),
    db().from('lender_contacts').select('id, lender_id, name, role, phone, email, notes'),
  ])
  const ls = unwrap<(Record<string, string | null> & { id: string; name: string; short_name: string | null; notes: string | null })[]>(rows)
  const cs = unwrap<(ExistingLender['contacts'][number] & { lender_id: string })[]>(contacts)
  const columns: (keyof LenderCsvFields)[] = ['status', 'nmls', 'website', 'portal_url', 'broker_id', 'portal_username', 'ae_name', 'ae_phone', 'ae_email', 'ae_covers', 'clause_name', 'clause_address_line1', 'clause_address_line2', 'clause_city', 'clause_state', 'clause_zip', 'insurance_email', 'insurance_fax', 'clause_notes']
  return {
    // With no lenders yet there's nothing to tell; the save says so if the script is missing.
    ready: ls.length === 0 || ls.some((l) => 'nmls' in l),
    lenders: ls.map((l) => ({
      id: l.id,
      name: l.name,
      shortName: l.short_name,
      notes: l.notes,
      values: Object.fromEntries(columns.map((c) => [c, l[c] ?? null])),
      contacts: cs.filter((c) => c.lender_id === l.id).map(({ lender_id: _l, ...c }) => c),
    })),
  }
}

/** Saves the import: changed lenders, new lenders and their contacts. Returns how many of each. */
export function useImportLenders() {
  const queryClient = useQueryClient()
  const { state } = useAuth()
  const orgId = state.status === 'signedIn' ? state.user.organizationId : null
  return useMutation({
    mutationFn: async ({ updates, adds }: { updates: LenderUpdate[]; adds: LenderCsvRow[] }) => {
      const saveContacts = async (lenderId: string, list: (LenderCsvContact & { id?: string | null })[]) => {
        for (const { id, ...c } of list) {
          const result = id ? await db().from('lender_contacts').update(c).eq('id', id).select('id') : await db().from('lender_contacts').insert({ ...c, organization_id: orgId, lender_id: lenderId }).select('id')
          if (unwrap<{ id: string }[]>(result).length === 0) throw new Error('Only owners and admins can change lender contacts.')
        }
      }
      let contacts = 0
      for (const u of updates) {
        const row = { ...u.changes, ...(u.notes && { notes: u.notes }) }
        if (Object.keys(row).length) {
          const rows = unwrap<{ id: string }[]>(await db().from('lenders').update(row).eq('id', u.lenderId).select('id'))
          if (rows.length === 0) throw new Error('Only owners and admins can change lenders.')
        }
        await saveContacts(u.lenderId, u.contacts)
        contacts += u.contacts.length
      }
      for (const a of adds) {
        const result = await db()
          .from('lenders')
          .insert({ organization_id: orgId, name: a.name, channel: 'wholesale', states: ['TX'], ...a.fields, status: a.fields.status ?? 'not_signed_up', notes: a.notes })
          .select('id')
        if (result.error?.code === '23505') throw new Error(`A lender named ${a.name} already exists.`)
        const rows = unwrap<{ id: string }[]>(result)
        if (rows.length === 0) throw new Error('Only owners and admins can add lenders.')
        await saveContacts(rows[0].id, a.contacts)
        contacts += a.contacts.length
      }
      return { updated: updates.length, added: adds.length, contacts }
    },
    onSuccess: () => {
      invalidateCatalog(queryClient)
      queryClient.invalidateQueries({ queryKey: ['lenderContacts'] })
    },
  })
}

/** Saves the clause fields of several lenders (the CSV import). */
export function useSaveClauses() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (items: { lenderId: string; clause: LenderClauseFields }[]) => {
      for (const it of items) {
        const rows = unwrap<{ id: string }[]>(await db().from('lenders').update(clauseRow(it.clause)).eq('id', it.lenderId).select('id'))
        if (rows.length === 0) throw new Error('Only owners and admins can change lenders.')
      }
    },
    onSuccess: () => invalidateCatalog(queryClient),
  })
}

export function useLenders() {
  return useQuery({
    queryKey: keys.lenders,
    queryFn: async () =>
      unwrap<LenderRow[]>(
        await db().from('lenders').select('*, programs(id, name, product_family, lien, doc_types, features, active, last_verified_on), guideline_documents(count)').order('name'),
      ).map(
        (r): Lender => ({
          id: r.id,
          name: r.name,
          shortName: r.short_name,
          status: r.status,
          channel: r.channel,
          aeName: r.ae_name,
          aePhone: r.ae_phone,
          aeEmail: r.ae_email,
          portalUrl: r.portal_url,
          compNotes: r.comp_notes,
          mortgageeClause: r.mortgagee_clause ?? null,
          clause: toClause(r),
          details: toDetails(r),
          logoPath: r.logo_path,
          showInQuickLinks: r.show_in_quick_links,
          states: r.states,
          notes: r.notes,
          programs: r.programs.map((p) => ({ id: p.id, name: p.name, family: p.product_family, lien: p.lien, docTypes: p.doc_types, features: p.features, active: p.active, lastVerifiedOn: p.last_verified_on })).sort((a, b) => a.name.localeCompare(b.name)),
          documentCount: r.guideline_documents[0]?.count ?? 0,
        }),
      ),
  })
}

/** How many matrices (typed or read) wait for review, by lender. */
export function usePendingReviewCounts() {
  return useQuery({
    queryKey: ['lenderImports', 'pendingCounts'],
    queryFn: async () => {
      const rows = unwrap<{ lender_id: string }[]>(await db().from('matrix_imports').select('lender_id').eq('status', 'pending_review'))
      const counts = new Map<string, number>()
      for (const r of rows) counts.set(r.lender_id, (counts.get(r.lender_id) ?? 0) + 1)
      return counts
    },
  })
}

/** Your files that chose a program from each lender (Row Level Security limits them to files you can see). */
export function useLenderLoans() {
  return useQuery({
    queryKey: ['lenderLoans'],
    queryFn: async () => {
      const rows = unwrap<{ loan_id: string; program: { lender_id: string } | null; loan: { stage: string; closing_date: string | null; funding_date: string | null; stage_changed_at: string } | null }[]>(
        await db()
          .from('loan_program_options')
          .select('loan_id, program:programs!loan_program_options_program_id_fkey(lender_id), loan:loans!loan_program_options_loan_id_fkey(stage, closing_date, funding_date, stage_changed_at)')
          .eq('status', 'chosen'),
      )
      const byLender = new Map<string, LenderLoan[]>()
      for (const r of rows) {
        if (!r.program || !r.loan) continue
        byLender.set(r.program.lender_id, [...(byLender.get(r.program.lender_id) ?? []), { stage: r.loan.stage, closingDate: r.loan.closing_date, fundingDate: r.loan.funding_date, stageChangedAt: r.loan.stage_changed_at }])
      }
      return byLender
    },
  })
}

export type LenderDraft = Omit<Lender, 'id' | 'programs' | 'documentCount'> & { id: string | null }

export const blankLender = (): LenderDraft => ({ id: null, name: '', shortName: null, status: 'not_signed_up', channel: 'wholesale', aeName: null, aePhone: null, aeEmail: null, portalUrl: null, compNotes: null, mortgageeClause: null, logoPath: null, states: ['TX'], notes: null })

const invalidateCatalog = (queryClient: ReturnType<typeof useQueryClient>) => {
  queryClient.invalidateQueries({ queryKey: keys.lenders })
  queryClient.invalidateQueries({ queryKey: keys.catalog })
}

export function useSaveLender() {
  const queryClient = useQueryClient()
  const { state } = useAuth()
  const orgId = state.status === 'signedIn' ? state.user.organizationId : null
  return useMutation({
    mutationFn: async (l: LenderDraft): Promise<string> => {
      if (!l.name.trim()) throw new Error('The lender needs a name.')
      const states = (l.states ?? []).map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z]{2}$/.test(s))
      const row = {
        name: l.name.trim(),
        short_name: l.shortName?.trim() || null,
        status: l.status,
        channel: l.channel,
        ae_name: l.aeName?.trim() || null,
        ae_phone: l.aePhone?.trim() || null,
        ae_email: l.aeEmail?.trim() || null,
        portal_url: normalizeUrl(l.portalUrl),
        comp_notes: l.compNotes?.trim() || null,
        // Sent only once there is one, so lenders still save before the Smart Fees script runs.
        ...(l.mortgageeClause?.trim() && { mortgagee_clause: l.mortgageeClause.trim() }),
        ...(l.clause && clauseRow(l.clause)),
        ...(l.details && detailsRow(l.details)),
        logo_path: l.logoPath?.trim() || null,
        // Sent only once the quick links script has run.
        ...(l.showInQuickLinks !== undefined && { show_in_quick_links: l.showInQuickLinks }),
        states: states.length ? states : null,
        notes: l.notes?.trim() || null,
      }
      const result = l.id ? await db().from('lenders').update(row).eq('id', l.id).select('id') : await db().from('lenders').insert({ ...row, organization_id: orgId }).select('id')
      if (result.error?.code === '23505') throw new Error('A lender with that name already exists.')
      const rows = unwrap<{ id: string }[]>(result)
      if (rows.length === 0) throw new Error('Only owners and admins can change lenders.')
      return rows[0].id
    },
    onSuccess: () => invalidateCatalog(queryClient),
  })
}

// ---------------------------------------------------------------------------
// Programs (the basics; matrices come from the import in step 6)
// ---------------------------------------------------------------------------

export interface LenderProgram {
  id: string
  name: string
  family: ProductFamily
  lien: Lien
  docTypes: DocType[]
  features: Feature[]
  purposes: MatrixPurpose[]
  termOptions: ProgramTerm[]
  loanAmountBasis: 'this_lien' | 'combined'
  active: boolean
  lastVerifiedOn: string | null
  hasApprovedMatrix: boolean
}

export function useLenderPrograms(lenderId: string) {
  return useQuery({
    queryKey: keys.lenderPrograms(lenderId),
    queryFn: async () =>
      unwrap<{ id: string; name: string; product_family: ProductFamily; lien: Lien; doc_types: DocType[]; features: Feature[]; purposes: MatrixPurpose[]; term_options: ProgramTerm[] | null; loan_amount_basis: 'this_lien' | 'combined'; active: boolean; last_verified_on: string | null; matrix_versions: { status: string }[] }[]>(
        await db().from('programs').select('id, name, product_family, lien, doc_types, features, purposes, term_options, loan_amount_basis, active, last_verified_on, matrix_versions(status)').eq('lender_id', lenderId).order('name'),
      ).map(
        (p): LenderProgram => ({ id: p.id, name: p.name, family: p.product_family, lien: p.lien, docTypes: p.doc_types, features: p.features, purposes: p.purposes, termOptions: p.term_options ?? [], loanAmountBasis: p.loan_amount_basis, active: p.active, lastVerifiedOn: p.last_verified_on, hasApprovedMatrix: p.matrix_versions.some((v) => v.status === 'approved') }),
      ),
  })
}

export type ProgramEdit = Pick<LenderProgram, 'id' | 'name' | 'family' | 'lien' | 'docTypes' | 'features' | 'purposes' | 'termOptions'>

/** Changes a program's product details and term options (owners and admins). Its matrix is changed only through a new matrix. */
export function useEditProgram(lenderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (p: ProgramEdit) => {
      if (!p.name.trim()) throw new Error('Give the program a name.')
      if (!p.docTypes.length || !p.purposes.length) throw new Error('Pick at least one doc type and one purpose.')
      const result = await db()
        .from('programs')
        .update({ name: p.name.trim(), product_family: p.family, lien: p.lien, doc_types: p.docTypes, features: p.features, purposes: p.purposes, term_options: p.termOptions, terms_months: [...new Set(p.termOptions.map(termMonths))] })
        .eq('id', p.id)
        .select('id')
      if (result.error?.code === '23505') throw new Error('This lender already has a program with that name.')
      if (unwrap<{ id: string }[]>(result).length === 0) throw new Error('Only owners and admins can change programs.')
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.lenderPrograms(lenderId) })
      queryClient.invalidateQueries({ queryKey: keys.lenders })
      invalidateCatalog(queryClient)
    },
  })
}

export function useSetProgramActive(lenderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      if (unwrap<{ id: string }[]>(await db().from('programs').update({ active }).eq('id', id).select('id')).length === 0) throw new Error('Only owners and admins can change programs.')
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.lenderPrograms(lenderId) })
      invalidateCatalog(queryClient)
    },
  })
}

/** A program or lender that's on a borrower file can't be deleted (loan_program_options keeps quote history). */
function onBorrowerFile(error: { code?: string; message: string }, what: string): Error {
  return error.code === '23503'
    ? new Error(`${what} is on a borrower file's lender comparison, so it can't be deleted. Retire it (or set the lender to Inactive) instead.`)
    : new Error(error.message)
}

/** Deletes a program with its matrices and rules. Owners and admins only. */
export function useDeleteProgram(lenderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await db().from('programs').delete().eq('id', id).select('id')
      if (error) throw onBorrowerFile(error, 'This program')
      if (!data?.length) throw new Error('Only owners and admins can delete programs.')
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.lenderPrograms(lenderId) })
      queryClient.invalidateQueries({ queryKey: keys.lenders })
      invalidateCatalog(queryClient)
    },
  })
}

/** Deletes a lender with its programs, matrices, documents and contacts. Owners and admins only. */
export function useDeleteLender() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const files = unwrap<{ storage_path: string | null }[]>(await db().from('guideline_documents').select('storage_path').eq('lender_id', id))
      const { data, error } = await db().from('lenders').delete().eq('id', id).select('id')
      if (error) throw onBorrowerFile(error, 'One of this lender\'s programs')
      if (!data?.length) throw new Error('Only owners and admins can delete lenders.')
      const paths = files.map((f) => f.storage_path).filter((p): p is string => !!p)
      if (paths.length) await db().storage.from('guideline-files').remove(paths)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.lenders })
      invalidateCatalog(queryClient)
    },
  })
}

// ---------------------------------------------------------------------------
// Guideline documents
// ---------------------------------------------------------------------------

export interface LenderDocument extends GuidelineDocument {
  uploadedAt: string
  programIds: string[]
  passageCount: number
  /** Whether every page's text is saved; undefined until the guideline pages script has run. */
  readStatus?: ReadStatus
}

export function useLenderDocuments(lenderId: string) {
  return useQuery({
    queryKey: keys.lenderDocuments(lenderId),
    queryFn: async () =>
      unwrap<
        (GuidelineDocumentRow & { uploaded_at: string; read_status?: ReadStatus; guideline_document_programs: { program_id: string }[]; guideline_passages: { count: number }[] })[]
      >(
        await db()
          .from('guideline_documents')
          .select('*, guideline_document_programs(program_id), guideline_passages(count)')
          .eq('lender_id', lenderId)
          .order('uploaded_at', { ascending: false }),
      ).map(
        (d): LenderDocument => ({
          ...toGuidelineDocument(d),
          readStatus: d.read_status,
          uploadedAt: d.uploaded_at,
          programIds: d.guideline_document_programs.map((l) => l.program_id),
          passageCount: d.guideline_passages[0]?.count ?? 0,
        }),
      ),
  })
}

/** A PDF read in the browser before upload: its text, searchable passages and what it looks like (no AI). */
export interface PreparedFile {
  file: File
  sha256: string
  pageCount: number
  /** Every page's text with its places. */
  pages: ReadPage[]
  /** Pages that are pictures, for the assistant to read after the upload. */
  scanned: number
  passages: ExtractedPassage[]
  guess: DocGuess
  /** The title of the same file already uploaded for this lender, if any. */
  duplicateOf: string | null
}

/** Reads a PDF in the browser: checks it, hashes it, pulls its text into passages and guesses what it is. Nothing is saved. */
export async function prepareGuidelineFile(lenderId: string, file: File): Promise<PreparedFile> {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) throw new Error(`${file.name} isn't a PDF.`)
  if (file.size > 50 * 1024 * 1024) throw new Error(`${file.name} is over 50 MB.`)
  const sha256 = await sha256Hex(await file.arrayBuffer())
  const same = unwrap<{ title: string }[]>(await db().from('guideline_documents').select('title').eq('lender_id', lenderId).eq('sha256', sha256))
  const read = await readPdfPages(await file.arrayBuffer())
  const pages = read.map((p) => p.lines.map((l) => l[0]))
  return { file, sha256, pageCount: pages.length, pages: read, scanned: read.filter((p) => p.source === 'unread').length, passages: splitIntoPassages(pages), guess: guessDocument({ fileName: file.name, pages }), duplicateOf: same[0]?.title ?? null }
}

/**
 * Links each of the lender's current documents that no program covers yet to
 * the programs it's about, guessed from its title and first pages (no AI): an
 * "FHA Overlay Guidelines" PDF joins the FHA program once that program exists.
 * Returns how many documents were linked.
 */
export async function linkUnlinkedDocuments(lenderId: string): Promise<number> {
  const docs = unwrap<{ id: string; title: string; organization_id: string; guideline_document_programs: { program_id: string }[] }[]>(
    await db().from('guideline_documents').select('id, title, organization_id, guideline_document_programs(program_id)').eq('lender_id', lenderId).eq('current', true),
  ).filter((d) => d.guideline_document_programs.length === 0)
  if (!docs.length) return 0
  const programs = unwrap<{ id: string; name: string; product_family: ProductFamily; lien: Lien; doc_types: DocType[]; features: Feature[] }[]>(await db().from('programs').select('id, name, product_family, lien, doc_types, features').eq('lender_id', lenderId).eq('active', true)).map((p) => ({ id: p.id, name: p.name, family: p.product_family, lien: p.lien, docTypes: p.doc_types, features: p.features }))
  if (!programs.length) return 0
  let linked = 0
  for (const d of docs) {
    const ids = matchPrograms((await guessStoredDocument(d)).product, programs)
    if (!ids.length) continue
    unwrap(await db().from('guideline_document_programs').insert(ids.map((program_id) => ({ document_id: d.id, program_id, organization_id: d.organization_id }))).select('document_id'))
    linked++
  }
  return linked
}

/** Guesses what an already-uploaded document is from its title and first passages (no AI), to set up its program. */
export async function guessStoredDocument(d: Pick<LenderDocument, 'id' | 'title'>): Promise<DocGuess> {
  const rows = unwrap<{ page: number; body: string }[]>(await db().from('guideline_passages').select('page, body').eq('document_id', d.id).order('position').limit(60))
  const pages: string[][] = []
  for (const r of rows) (pages[r.page - 1] ??= []).push(r.body)
  return guessDocument({ fileName: d.title, pages: Array.from(pages, (p) => p ?? []) })
}

export interface UploadInput {
  lenderId: string
  prepared: PreparedFile
  docType: GuidelineDocument['docType']
  title: string
  versionLabel: string | null
  effectiveDate: string | null
  programIds: string[]
  /** An older document this one replaces (marked superseded). */
  replacesId: string | null
}

const safeName = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'document.pdf'

/** Stores a prepared PDF with its pages and passages and links it to programs. One dated ahead waits for its date, and the one it replaces stays in use until then. Undoes the upload if a later step fails. */
export async function uploadGuidelineDocument(organizationId: string, u: UploadInput): Promise<{ documentId: string; storagePath: string; pages: number; passages: number }> {
  const { file, sha256, passages, pageCount } = u.prepared
  if (u.prepared.duplicateOf) throw new Error(`This exact file is already uploaded as "${u.prepared.duplicateOf}".`)
  const ready = await guidelinePagesReady()
  const waits = ready && startsLater(u.effectiveDate, todayIso())
  const path = `${organizationId}/${u.lenderId}/${crypto.randomUUID().slice(0, 8)}-${safeName(file.name)}`
  const stored = await db().storage.from('guideline-files').upload(path, file, { contentType: 'application/pdf', upsert: false })
  if (stored.error) throw new Error(stored.error.message)

  let documentId: string | null = null
  try {
    documentId = unwrap<{ id: string }>(
      await db()
        .from('guideline_documents')
        .insert({ organization_id: organizationId, lender_id: u.lenderId, doc_type: u.docType, title: u.title.trim() || file.name, version_label: u.versionLabel, effective_date: u.effectiveDate, page_count: pageCount, sha256, storage_path: path, current: !waits })
        .select('id')
        .single(),
    ).id
    for (let i = 0; i < passages.length; i += 500) {
      unwrap(await db().from('guideline_passages').insert(passages.slice(i, i + 500).map((p) => ({ organization_id: organizationId, document_id: documentId, position: p.position, page: p.page, section_number: p.sectionNumber, heading: p.heading, body: p.body }))).select('id'))
    }
    if (ready) await saveGuidelinePages(organizationId, documentId, u.prepared.pages)
    if (u.programIds.length) unwrap(await db().from('guideline_document_programs').insert(u.programIds.map((program_id) => ({ document_id: documentId, program_id, organization_id: organizationId }))).select('document_id'))
    // The database marks the old one superseded now, or on the new one's date.
    if (u.replacesId) unwrap(await db().from('guideline_documents').update(ready ? { superseded_by: documentId } : { current: false }).eq('id', u.replacesId).select('id'))
  } catch (e) {
    if (documentId) await db().from('guideline_documents').delete().eq('id', documentId)
    await db().storage.from('guideline-files').remove([path])
    throw e
  }
  return { documentId: documentId!, storagePath: path, pages: pageCount, passages: passages.length }
}

export function useUploadGuidelineDocument(lenderId: string) {
  const queryClient = useQueryClient()
  const { state } = useAuth()
  const orgId = state.status === 'signedIn' ? state.user.organizationId : null
  return useMutation({
    mutationFn: (u: UploadInput) => {
      if (!orgId) throw new Error('Not signed in to a company.')
      return uploadGuidelineDocument(orgId, u)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.lenderDocuments(lenderId) })
      queryClient.invalidateQueries({ queryKey: keys.lenders })
      queryClient.invalidateQueries({ queryKey: ['programGuidelines'] })
    },
  })
}

/** Which programs a document covers, and whether it's the current version. */
export function useUpdateLenderDocument(lenderId: string) {
  const queryClient = useQueryClient()
  const { state } = useAuth()
  const orgId = state.status === 'signedIn' ? state.user.organizationId : null
  return useMutation({
    mutationFn: async ({ id, current, programIds }: { id: string; current?: boolean; programIds?: string[] }) => {
      if (current !== undefined && unwrap<{ id: string }[]>(await db().from('guideline_documents').update({ current }).eq('id', id).select('id')).length === 0) throw new Error('Only owners and admins can change documents.')
      if (programIds) {
        unwrap(await db().from('guideline_document_programs').delete().eq('document_id', id).select('document_id'))
        if (programIds.length) unwrap(await db().from('guideline_document_programs').insert(programIds.map((program_id) => ({ document_id: id, program_id, organization_id: orgId }))).select('document_id'))
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.lenderDocuments(lenderId) })
      queryClient.invalidateQueries({ queryKey: ['programGuidelines'] })
    },
  })
}

export function useDeleteLenderDocument(lenderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (d: Pick<LenderDocument, 'id' | 'storagePath'>) => {
      const rows = unwrap<{ id: string }[]>(await db().from('guideline_documents').delete().eq('id', d.id).select('id'))
      if (rows.length === 0) throw new Error('Only owners and admins can delete documents.')
      if (d.storagePath) await db().storage.from('guideline-files').remove([d.storagePath])
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.lenderDocuments(lenderId) })
      queryClient.invalidateQueries({ queryKey: keys.lenders })
      queryClient.invalidateQueries({ queryKey: ['programGuidelines'] })
    },
  })
}
