import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { db, unwrap } from './client'
import type { NoteKind } from './types'

/** A note as the pipeline's hover preview shows it. */
export interface PreviewNote {
  id: string
  kind: NoteKind
  body: string
  createdAt: string
  author: string | null
}

export interface FileNotes {
  count: number
  /** Newest first, at most LATEST. */
  latest: PreviewNote[]
}

const LATEST = 3
/** Loan ids per request, so the address stays short. */
const CHUNK = 80

interface Row {
  id: string
  loan_id: string
  kind: NoteKind
  body: string
  created_at: string
  author: { full_name: string | null; email: string } | null
}

/**
 * The notes written on each pipeline file (tagged with that loan), for the
 * card's note count and the hover preview's latest notes. Under ['notes'], so
 * adding a note anywhere refreshes it.
 */
export function usePipelineNotes(loanIds: string[]) {
  const ids = [...new Set(loanIds)].sort()
  return useQuery({
    queryKey: ['notes', 'pipeline', ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const byLoan = new Map<string, FileNotes>()
      for (let i = 0; i < ids.length; i += CHUNK) {
        const rows = unwrap<Row[]>(
          await db()
            .from('notes')
            .select('id, loan_id, kind, body, created_at, author:profiles!notes_author_id_fkey ( full_name, email )')
            .in('loan_id', ids.slice(i, i + CHUNK))
            .order('created_at', { ascending: false }),
        )
        for (const r of rows) {
          const f = byLoan.get(r.loan_id) ?? { count: 0, latest: [] }
          f.count++
          if (f.latest.length < LATEST) f.latest.push({ id: r.id, kind: r.kind, body: r.body, createdAt: r.created_at, author: r.author ? r.author.full_name || r.author.email : null })
          byLoan.set(r.loan_id, f)
        }
      }
      return byLoan
    },
  })
}

/** A quick note from the hover preview: on the primary borrower, tagged with this loan. */
export function useAddQuickNote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { organizationId: string; contactId: string; loanId: string; body: string }) => {
      unwrap(await db().from('notes').insert({ organization_id: input.organizationId, contact_id: input.contactId, loan_id: input.loanId, kind: 'note', body: input.body.trim() }).select('id'))
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notes'] }),
  })
}
