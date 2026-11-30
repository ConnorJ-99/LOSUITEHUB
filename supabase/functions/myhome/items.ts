// Which document items a borrower sees in MyHome (conditions in MyHome,
// Connor 2026-11-30). Pure; the myhome function reads the rows and uses this
// for both the list and the upload check.

export interface ItemCondition {
  show_in_myhome: boolean
  contact_id: string | null
  status: string
}

export interface MyHomeItem {
  contact_id: string | null
  condition_id: string | null
  rule_key: string
  status: string
  /** 'info' = asks for answers instead of a file. */
  ask?: string
  condition: ItemCondition | null
}

/** The item a condition makes for itself when it's switched on. */
export const isConditionItem = (ruleKey: string) => ruleKey.startsWith('condition_')

/**
 * This person's items: theirs, unless the condition is switched off; and the
 * whole file's, only when the condition is switched on for them or everyone.
 * Waived items never show. A condition's own item (or an info request) stops showing as needed once
 * the condition is submitted, cleared or waived. A whole-file item is left out
 * when they have the same one of their own.
 */
export function myHomeItems<T extends MyHomeItem>(items: T[], contactId: string): T[] {
  const ok = items.filter((i) => {
    if (i.status === 'waived') return false
    if ((isConditionItem(i.rule_key) || i.ask === 'info') && (i.status === 'requested' || i.status === 'rejected') && ['submitted', 'cleared', 'waived'].includes(i.condition?.status ?? '')) return false
    if (i.contact_id === contactId) return !i.condition_id || i.condition?.show_in_myhome === true
    return i.contact_id === null && i.condition?.show_in_myhome === true && (i.condition.contact_id === null || i.condition.contact_id === contactId)
  })
  return ok.filter((i) => i.contact_id !== null || !ok.some((o) => o.contact_id === contactId && o.condition_id === i.condition_id && o.rule_key === i.rule_key))
}
