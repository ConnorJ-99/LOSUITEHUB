// What a person sees while a document's scanned pages are copied out (step 7).
import { confirmAction } from '@/components/shared'

export const progressLabel = (done: number, total: number) => (total === 1 ? 'Reading the scan…' : `Reading scanned page ${done} of ${total}…`)

/** Asks before reading a lot of scanned pages: each one is a picture sent to the AI, once. */
export const confirmScans = (pages: number, fileName: string) =>
  confirmAction(`${fileName} has ${pages} scanned pages. Each is sent to the AI as a picture, once, at about 2¢ a page (around $${(pages * 0.02).toFixed(2)}). Read them?`, { confirmLabel: `Read ${pages} pages` })
