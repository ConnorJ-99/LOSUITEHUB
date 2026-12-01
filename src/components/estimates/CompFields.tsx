import type { CompPaidBy } from '@/lib/calc/estimateComp'

/** Who pays the LO's comp on an estimate. Only the file's LO and the Admin login see it, never on a document. */
export const COMP_PAID_BY: { value: CompPaidBy; label: string }[] = [
  { value: 'borrower', label: 'Borrower paid' },
  { value: 'lender', label: 'Lender paid' },
]
