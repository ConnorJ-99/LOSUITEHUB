// Closing a "Needs attention today" line (Connor, 2026-12-15: "be able to close
// out of them so they arent there"). Closing only hides the line on this
// computer for that login; the task or the file is not changed.
//
// A closed line stays hidden while its reason is the same (the same task, or
// the same file with the same message in the same stage). When the reason
// changes (the file moves stage, the closing date comes up, the task is
// renamed), it shows again. The day counts ("47d in stage") don't count as a
// change, or a closed line would come back every morning.

/** Hidden lines: the line's key and the reason it was closed for. */
export type HiddenAttention = Record<string, string>

interface Line {
  key: string
  what: string
  stage: string
}

/** What makes a line the "same" line: its message and the stage. */
export const attentionReason = (a: Line): string => `${a.what}|${a.stage}`

/** The lines still showing, and how many are hidden. */
export function splitHidden<A extends Line>(items: A[], hidden: HiddenAttention): { shown: A[]; hiddenCount: number } {
  const shown = items.filter((a) => hidden[a.key] !== attentionReason(a))
  return { shown, hiddenCount: items.length - shown.length }
}

/** Forgets closed lines that are gone or whose reason changed, so the list stays small. */
export function pruneHidden(hidden: HiddenAttention, items: Line[]): HiddenAttention {
  const out: HiddenAttention = {}
  for (const a of items) if (hidden[a.key] === attentionReason(a)) out[a.key] = hidden[a.key]
  return out
}
