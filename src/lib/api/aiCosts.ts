// What reading each document on a file has cost, from the assistant's log.
import { useQuery } from '@tanstack/react-query'
import { documentCosts, type LoggedRun } from '@/lib/ai/cost'
import { db } from './client'

const READING_TASKS = ['document_page_read', 'document_read', 'contract_read']
export const documentCostsKey = (loanId: string) => ['documentCosts', loanId] as const

interface RunRow {
  id: string
  task_type: string
  model: string | null
  input_tokens: number | null
  output_tokens: number | null
  input_ref: { documentId?: string; documentIds?: string[] } | null
}

/** Cost so far by document id. Empty when the log can't be read: a cost is never worth an error. */
export function useDocumentCosts(loanId: string) {
  return useQuery({
    queryKey: documentCostsKey(loanId),
    queryFn: async () => {
      const runs: LoggedRun[] = []
      for (let from = 0; ; from += 1000) {
        const r = await db().from('ai_runs').select('id, task_type, model, input_tokens, output_tokens, input_ref').eq('loan_id', loanId).in('task_type', READING_TASKS).order('id').range(from, from + 999)
        if (r.error) break
        for (const x of r.data as RunRow[]) runs.push({ id: x.id, task: x.task_type, model: x.model, inputTokens: x.input_tokens, outputTokens: x.output_tokens, documentIds: x.input_ref?.documentIds ?? (x.input_ref?.documentId ? [x.input_ref.documentId] : []) })
        if (r.data.length < 1000) break
      }
      return documentCosts(runs)
    },
  })
}
