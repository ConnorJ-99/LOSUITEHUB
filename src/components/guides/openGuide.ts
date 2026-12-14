// One guide viewer for the whole app: any screen opens a lender guide at a
// page with openGuide(), and GuideViewerHost (once in the app shell) shows it.

export interface GuideRequest {
  storagePath: string
  page?: number | null
  /** The words to highlight on that page. */
  quote?: string | null
}

let current: GuideRequest | null = null
const listeners = new Set<() => void>()

export function openGuide(request: GuideRequest) {
  current = { ...request }
  listeners.forEach((l) => l())
}

export function closeGuide() {
  current = null
  listeners.forEach((l) => l())
}

export const currentGuide = () => current

export const subscribeGuide = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
