import { useCallback, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth/context'
import type { StudioState } from './model'
import { loadStudio, saveStudio } from './studio'

// One copy of each login's tasks, feed and Media, shared by Agent Studio and
// Media, kept in this browser under that login.
const byUser = new Map<string, StudioState>()
const listeners = new Set<() => void>()

const get = (userId: string) => {
  let s = byUser.get(userId)
  if (!s) byUser.set(userId, (s = loadStudio(userId)))
  return s
}

function updateFor(userId: string, change: (s: StudioState) => StudioState) {
  const current = get(userId)
  const next = change(current)
  if (next === current) return
  if (!saveStudio(userId, next)) {
    toast.error('This browser is out of room to save that. Try a smaller picture.')
    return
  }
  byUser.set(userId, next)
  listeners.forEach((l) => l())
}

/** The signed-in person's studio and a way to change it. */
export function useStudio() {
  const { state: auth } = useAuth()
  const userId = auth.status === 'signedIn' || auth.status === 'preview' ? auth.user.id : 'signed-out'
  const state = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => get(userId),
    () => get(userId),
  )
  const update = useCallback((change: (s: StudioState) => StudioState) => updateFor(userId, change), [userId])
  return { state, update }
}
