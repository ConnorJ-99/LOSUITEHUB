import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { buildSample, type StudioState } from './sample'
import { loadStudio, saveStudio } from './studio'

// One copy of the Agent Studio data for both pages (Agent Studio and Media),
// kept in this browser.
let current: StudioState | null = null
const listeners = new Set<() => void>()

const get = () => (current ??= loadStudio())

export function updateStudio(change: (s: StudioState) => StudioState) {
  const next = change(get())
  if (next === current) return
  if (!saveStudio(next)) {
    toast.error('This browser is out of room to save that. Try a smaller picture.')
    return
  }
  current = next
  listeners.forEach((l) => l())
}

/** Puts the sample data back. */
export const resetStudio = () => updateStudio(() => buildSample())

export function useStudio(): StudioState {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    get,
    get,
  )
}
