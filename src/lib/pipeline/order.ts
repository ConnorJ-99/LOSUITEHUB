// The board's card order (Connor, 2026-12-14): "My order" lets a person drag
// cards up and down a column, and "Newest in pipeline" puts the files most
// recently added to MPS-HQ on top (loans.created_at, not when the lead first
// reached the CRM).
//
// A column remembers only the cards someone placed, as the top of the column
// in that order. Every other card follows below in the normal order, so a new
// file is never hidden among old placements.

export type BoardSortId = 'mine' | 'newest'
export const BOARD_SORTS: readonly { id: BoardSortId; label: string }[] = [
  { id: 'mine', label: 'My order' },
  { id: 'newest', label: 'Newest in pipeline' },
]
export const isBoardSort = (v: string): v is BoardSortId => BOARD_SORTS.some((s) => s.id === v)

/** Placed cards per column, top first. */
export type PlacedOrder = Record<string, string[]>

/** Newest first, by when the file was added to the pipeline. */
export const newestFirst = <F extends { createdAt: string }>(files: F[]): F[] => [...files].sort((a, b) => b.createdAt.localeCompare(a.createdAt))

/** The placed cards on top in their order, then the rest as they came (already sorted). */
export function applyOrder<F extends { id: string }>(files: F[], placed: string[] | undefined): F[] {
  if (!placed?.length) return files
  const byId = new Map(files.map((f) => [f.id, f]))
  const top = placed.flatMap((id) => byId.get(id) ?? [])
  const onTop = new Set(top.map((f) => f.id))
  return [...top, ...files.filter((f) => !onTop.has(f.id))]
}

/**
 * The column's placed cards after one is dragged to `to` (its index in the
 * column as shown). Everything above the dropped card becomes placed too, so
 * the card stays where it was put; cards below stay in the normal order.
 */
export function placeCard(shown: string[], placed: string[] | undefined, id: string, to: number): string[] {
  const from = shown.indexOf(id)
  if (from < 0) return placed ?? []
  const next = shown.filter((x) => x !== id)
  const at = Math.max(0, Math.min(to, next.length))
  next.splice(at, 0, id)
  const kept = (placed ?? []).filter((x) => shown.includes(x))
  const count = Math.max(at + 1, kept.length + (kept.includes(id) ? 0 : 1))
  return next.slice(0, count)
}

/** Drops cards that are no longer in any column (closed, lost, deleted). */
export function prune(order: PlacedOrder, live: Set<string>): PlacedOrder {
  const out: PlacedOrder = {}
  for (const [column, ids] of Object.entries(order)) {
    const kept = ids.filter((id) => live.has(id))
    if (kept.length) out[column] = kept
  }
  return out
}
