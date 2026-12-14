// Finds where a quote the AI read sits on a PDF page (Stage 4d-2): which of
// the page's text items it covers, so the viewer can highlight them. Matching
// ignores case, extra spaces, "$" and commas. When the quote isn't there, the
// value is tried the same way (the AI may have quoted "YTD 33,419.76" from a
// table where the label and the number are far apart). Pure, tested.

const norm = (s: string) => s.toLowerCase().replace(/[$,]/g, '').replace(/\s+/g, ' ').trim()
const compact = (s: string) => norm(s).replace(/ /g, '')

/** Letters and digits only: for a long quote whose dashes, quotation marks or line-break hyphens differ from the page. */
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const PLAIN_MIN = 16

/** The first and last text item (inclusive) a text covers, and how far into the first it starts and into the last it ends (0 to 1). */
export interface QuotePlace {
  first: number
  last: number
  from: number
  to: number
}

function findIn(items: string[], text: string, compact: (s: string) => string): QuotePlace | null {
  const want = compact(text)
  if (want.length < 2) return null
  // Join the items without spaces, remembering where each one starts.
  let joined = ''
  const starts: number[] = []
  for (const it of items) {
    starts.push(joined.length)
    joined += compact(it)
  }
  starts.push(joined.length)
  const at = joined.indexOf(want)
  if (at < 0) return null
  const end = at + want.length - 1
  let first = 0
  let last = 0
  for (let i = 0; i < items.length; i++) {
    if (starts[i] <= at) first = i
    if (starts[i] <= end) last = i
  }
  const share = (i: number, chars: number) => (chars - starts[i]) / (starts[i + 1] - starts[i] || 1)
  return { first, last, from: share(first, at), to: share(last, end + 1) }
}

/** Where a quote sits among a page's text items or saved lines, or null. */
export function locateQuote(items: string[], quote: string): QuotePlace | null {
  return findIn(items, quote, compact) ?? (plain(quote).length >= PLAIN_MIN ? findIn(items, quote, plain) : null)
}

/**
 * Where a quote sits, in pieces when it doesn't run straight through (a long
 * passage with a table's lines or a running header in between). Needs at least
 * half its pieces on the page, else nothing: better no highlight than a wrong one.
 */
export function locatePieces(items: string[], quote: string): QuotePlace[] {
  const whole = locateQuote(items, quote)
  if (whole) return [whole]
  const words = quote.split(/\s+/).filter(Boolean)
  if (words.length < 12) return []
  const pieces: string[] = []
  for (let i = 0; i < words.length; i += 6) pieces.push(words.slice(i, i + 6).join(' '))
  const found = pieces.flatMap((p) => (plain(p).length >= PLAIN_MIN ? (locateQuote(items, p) ?? []) : []))
  return found.length * 2 >= pieces.length ? found : []
}

export interface QuoteMatch {
  first: number
  last: number
  /** What matched: the quote, or only the value. */
  by: 'quote' | 'value'
}

export function findQuote(items: string[], quote: string, value?: string | number | null): QuoteMatch | null {
  const q = locateQuote(items, quote)
  if (q) return { first: q.first, last: q.last, by: 'quote' }
  if (value == null || value === '') return null
  // Money as read is a plain number; on the page it has commas and two decimals.
  const text = typeof value === 'number' ? value.toFixed(2) : String(value)
  const v = findIn(items, text, compact) ?? (typeof value === 'number' && Number.isInteger(value) ? findIn(items, String(value), compact) : null)
  return v ? { first: v.first, last: v.last, by: 'value' } : null
}

export const normalizeQuote = norm
