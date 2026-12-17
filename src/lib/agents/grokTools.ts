// Settings → Grok: what each person's own Grok Build agents may do in MPS-HQ
// through the grok-tools Edge Function (Connor, 2026-12-15). Keep the keys in
// step with supabase/functions/grok-tools/rules.ts and grok_tools_set_permission().

export type GrokPermission = 'read' | 'tasks' | 'notes' | 'stage' | 'loanDetails' | 'documents' | 'clients' | 'partners' | 'milestones' | 'conditions' | 'upload'

export const GROK_PERMISSIONS: readonly { key: GrokPermission; label: string; hint: string }[] = [
  { key: 'read', label: 'Read pipeline and files', hint: 'List your files and open one: facts, team, dates, steps, tasks, notes, conditions, documents' },
  { key: 'tasks', label: 'Create and complete tasks', hint: 'Tasks are assigned to you' },
  { key: 'notes', label: 'Add notes', hint: 'Marked "From Grok:"' },
  { key: 'stage', label: "Move a file's stage", hint: 'Active stages only; Closed, Lost and Nurture stay with you' },
  { key: 'loanDetails', label: 'Edit loan details', hint: 'Amount, price, rate, term, program, lender, loan numbers, next action' },
  { key: 'documents', label: 'Organize documents', hint: 'Rename, move between conditions' },
  { key: 'clients', label: 'Add new clients', hint: 'New lead files assigned to you, like New Lead; never a second record for someone already in MPS-HQ' },
  { key: 'partners', label: 'Realtors and deal contacts', hint: "Find and add partners, update their details, put one on a file's team (buyer's agent, listing agent, title...)" },
  { key: 'milestones', label: 'Milestones and dates', hint: 'Contract, option and closing dates; mark steps done (appraisal, approval, clear to close...) and partners notified. Closing and funding stay with you' },
  { key: 'conditions', label: 'Manage conditions', hint: 'Add, update and clear; never removed, never shown in MyHome by Grok' },
  { key: 'upload', label: 'Upload documents', hint: 'PDFs and photos up to 10 MB onto a file, optionally under a condition; never shared in MyHome' },
]

export interface GrokToolsStatus {
  connected: boolean
  last4: string | null
  madeAt: string | null
  lastUsedAt: string | null
  permissions: Record<GrokPermission, boolean>
}

/** The database's answer (grok_tools_status) as the card uses it; everything off when unsure. */
export function readGrokToolsStatus(raw: unknown): GrokToolsStatus {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  return {
    connected: r.connected === true,
    last4: str(r.last4),
    madeAt: str(r.madeAt),
    lastUsedAt: str(r.lastUsedAt),
    permissions: Object.fromEntries(GROK_PERMISSIONS.map((p) => [p.key, r[p.key] === true])) as Record<GrokPermission, boolean>,
  }
}

/** The address to paste into Grok: the project's grok-tools function. */
export function grokToolsAddress(supabaseUrl: string | undefined): string | null {
  const base = (supabaseUrl ?? '').trim().replace(/\/+$/, '')
  return /^https:\/\/[^/]+$/.test(base) ? `${base}/functions/v1/grok-tools` : null
}
