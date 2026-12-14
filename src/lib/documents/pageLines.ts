// A PDF page's text as lines with where each one sits (Scenario Desk step 1).
// Places are fractions of the page as it's shown, from the top left, so a
// highlight drawn from them fits at any zoom. Pure: the PDF reader hands in
// the page's text items and how to turn PDF points into the page's own size.

/** [text, left, top, width, height]: how a line is saved in guideline_pages.lines. */
export type PageLine = [text: string, x: number, y: number, w: number, h: number]

export interface RawItem {
  str: string
  hasEOL: boolean
  transform: number[]
  width: number
  height: number
}

/** The page at scale 1: its size, and PDF points turned into points on it. */
export interface PageFrame {
  width: number
  height: number
  toPage: (x: number, y: number) => number[]
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))
const round = (n: number) => Math.round(n * 10000) / 10000

type Box = [left: number, top: number, right: number, bottom: number]

/** Where a text item sits on the page, turned text included. */
function itemBox(i: RawItem, f: PageFrame): Box {
  const [a, b, c, d, x, y] = i.transform
  const along = Math.hypot(a, b) || 1
  const up = Math.hypot(c, d) || 1
  const h = i.height || up
  const corners = [
    [0, 0],
    [i.width, 0],
    [0, h],
    [i.width, h],
  ].map(([u, v]) => f.toPage(x + (a / along) * u + (c / up) * v, y + (b / along) * u + (d / up) * v))
  const xs = corners.map((p) => p[0])
  const ys = corners.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/** The page's lines in reading order. A new line starts when the text moves to a new baseline. */
export function linesFromItems(items: RawItem[], frame: PageFrame): PageLine[] {
  const out: PageLine[] = []
  let text = ''
  let box: Box | null = null
  let lastY: number | null = null
  const flush = () => {
    if (text.trim() && box) {
      const [l, t, r, b] = [clamp(box[0] / frame.width), clamp(box[1] / frame.height), clamp(box[2] / frame.width), clamp(box[3] / frame.height)]
      out.push([text.trim(), round(l), round(t), round(r - l), round(b - t)])
    }
    text = ''
    box = null
  }
  for (const i of items) {
    const y = i.transform[5]
    if (lastY !== null && Math.abs(y - lastY) > 2 && text.trim()) flush()
    text += i.str
    if (i.str.trim()) {
      const b = itemBox(i, frame)
      box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b
    }
    lastY = y
    if (i.hasEOL) {
      flush()
      lastY = null
    }
  }
  flush()
  return out
}

export type PageSource = 'pdf' | 'scan' | 'blank' | 'unread'

/**
 * Whether a page's own text can be trusted, or it's a picture for the AI to
 * read. A page with little text and a picture on it is a scan (a stamp or a
 * page number over the image); nothing on it at all is blank.
 */
export function pageSource(lines: PageLine[], hasImage: boolean, hasInk: () => Promise<boolean> | boolean): Promise<PageSource> | PageSource {
  const characters = lines.reduce((n, l) => n + l[0].replace(/\s/g, '').length, 0)
  if (characters >= 40 || (characters > 0 && !hasImage)) return 'pdf'
  const ink = hasInk()
  return ink instanceof Promise ? ink.then((yes) => (yes ? 'unread' : 'blank')) : ink ? 'unread' : 'blank'
}
