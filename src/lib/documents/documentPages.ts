// What a borrower's PDF page has besides its plain text, worked out in pure
// code (step 7): boxes filled in on a form, notes typed on top, and whether
// the page is a scan. The PDF reader (pdfText.ts) hands in what it found.
import type { PageLine, PageFrame } from './pageLines'

/** The parts of a PDF annotation used here (pdfjs getAnnotations). */
export interface PdfAnnotation {
  subtype?: string
  fieldType?: string
  fieldValue?: unknown
  checkBox?: boolean
  radioButton?: boolean
  exportValue?: unknown
  buttonValue?: unknown
  hidden?: boolean
  contentsObj?: { str?: string }
  textContent?: string[]
  rect?: number[]
}

const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000

/** Filled-in form boxes, checkboxes and typed notes as lines. They aren't part of a PDF page's own text. */
export function annotationLines(annotations: PdfAnnotation[], frame: PageFrame): PageLine[] {
  return annotations.flatMap((a): PageLine[] => {
    if (a.hidden || !a.rect || a.rect.length < 4) return []
    let text = ''
    if (a.subtype === 'Widget' && a.fieldType === 'Btn') {
      if (!a.checkBox && !a.radioButton) return []
      const on = a.checkBox ? a.exportValue : a.buttonValue
      text = a.fieldValue != null && a.fieldValue !== 'Off' && a.fieldValue !== '' && (on == null || a.fieldValue === on) ? '[x]' : '[ ]'
    } else if (a.subtype === 'Widget' && (a.fieldType === 'Tx' || a.fieldType === 'Ch')) {
      text = (Array.isArray(a.fieldValue) ? a.fieldValue : [a.fieldValue]).filter((v): v is string => typeof v === 'string').join(', ')
    } else if (a.subtype === 'FreeText') {
      text = a.contentsObj?.str || (a.textContent ?? []).join(' ')
    }
    text = text.replace(/\s+/g, ' ').trim()
    if (!text) return []
    const [x1, y1] = frame.toPage(a.rect[0], a.rect[1])
    const [x2, y2] = frame.toPage(a.rect[2], a.rect[3])
    const [left, top] = [Math.min(x1, x2) / frame.width, Math.min(y1, y2) / frame.height]
    return [[text, round(left), round(top), round(Math.abs(x2 - x1) / frame.width), round(Math.abs(y2 - y1) / frame.height)]]
  })
}

/** Drawing steps that matter here, by pdfjs's own numbers (handed in, so this file needs no PDF library). */
export interface DrawOps {
  save: number
  restore: number
  transform: number
  formBegin: number
  formEnd: number
  textMode: number
  showText: number[]
  images: number[]
  path: number
  fills: number[]
}

/** Less text than this over a full-page picture is a stamp, not the page. */
const STAMP_CHARS = 300

type Matrix = [number, number, number, number, number, number]
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]
const isMatrix = (v: unknown): v is Matrix => v != null && typeof v === 'object' && (v as { length?: number }).length === 6

/**
 * Whether a page with text on it is really a scan. Pictures cover most of it,
 * and the text is either hidden behind them (what a scanner's own text reading
 * leaves, often wrong) or just a stamp over them (a DocuSign envelope number, a
 * fax header). The picture is read instead.
 */
export function isScan(fns: number[], args: unknown[], pageArea: number, characters: number, ops: DrawOps): boolean {
  let m: Matrix = [1, 0, 0, 1, 0, 0]
  const stack: Matrix[] = []
  let pictures = 0
  let hidden = 0
  let shown = 0
  let invisible = false
  fns.forEach((f, i) => {
    const a = args[i] as unknown[] | null
    if (f === ops.save) stack.push(m)
    else if (f === ops.restore || f === ops.formEnd) m = stack.pop() ?? m
    else if (f === ops.transform && isMatrix(a)) m = times(m, a)
    else if (f === ops.formBegin) {
      stack.push(m)
      if (isMatrix(a?.[0])) m = times(m, a[0])
    } else if (f === ops.textMode) invisible = a?.[0] === 3
    else if (ops.showText.includes(f)) {
      if (invisible) hidden++
      else shown++
    } else if (ops.images.includes(f)) {
      const share = Math.abs(m[0] * m[3] - m[1] * m[2]) / pageArea
      pictures += share
      // Painted over the text that came before it.
      if (share > 0.6) {
        hidden += shown
        shown = 0
      }
    }
  })
  return pictures > 0.6 && (hidden > shown || characters < STAMP_CHARS)
}

/**
 * Ticks drawn as shapes, not typed: e-signing tools (Authentisign) draw each
 * box as a small square and put a check inside the ticked ones. Each comes
 * back as a ✓ line where it sits, so pageText() puts it beside its box.
 */
export function drawnTicks(fns: number[], args: unknown[], frame: PageFrame, ops: DrawOps): PageLine[] {
  let m: Matrix = [1, 0, 0, 1, 0, 0]
  const stack: Matrix[] = []
  const out: PageLine[] = []
  let box: { x: number; y: number; w: number; h: number; step: number } | null = null
  fns.forEach((f, i) => {
    const a = args[i] as unknown[] | null
    if (f === ops.save) stack.push(m)
    else if (f === ops.restore || f === ops.formEnd) m = stack.pop() ?? m
    else if (f === ops.transform && isMatrix(a)) m = times(m, a)
    else if (f === ops.formBegin) {
      stack.push(m)
      if (isMatrix(a?.[0])) m = times(m, a[0])
    } else if (f === ops.path) {
      const size = a?.[2] as number[] | undefined
      if (!size || size.length < 4) return
      const at = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
      const [[x1, y1], [x2, y2]] = [at(size[0], size[1]), at(size[2], size[3])]
      const [x, y, w, h] = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)]
      const inside = box && i - box.step < 12 && x >= box.x - 0.5 && y >= box.y - 0.5 && x + w <= box.x + box.w + 2 && y + h <= box.y + box.h + 2
      if (box && inside && h < box.h * 0.8 && w > h * 1.15 && w > box.w * 0.5 && (a?.[0] as unknown[]).length >= 8 && ops.fills.includes(fns[i + 1])) {
        const [left, bottom] = frame.toPage(box.x, box.y)
        const [right, top] = frame.toPage(box.x + box.w, box.y + box.h)
        out.push(['✓', round(Math.min(left, right) / frame.width), round(Math.min(top, bottom) / frame.height), round(Math.abs(right - left) / frame.width), round(Math.abs(bottom - top) / frame.height)])
        box = null
      } else if (w >= 6 && w <= 18 && h >= 6 && h <= 18 && Math.abs(w - h) < 2.5) box = { x, y, w, h, step: i }
    }
  })
  return out
}

/** Text whose letters didn't come through (a PDF with a broken font): mostly symbols that aren't words, numbers or punctuation. */
export function looksGarbled(lines: PageLine[]): boolean {
  const text = lines.map((l) => l[0]).join('').replace(/\s/g, '')
  if (text.length < 40) return false
  const odd = text.match(/[^\p{L}\p{N}\p{P}\p{S}]|�/gu)?.length ?? 0
  const plain = text.match(/[a-z0-9]/gi)?.length ?? 0
  return odd / text.length > 0.1 || plain / text.length < 0.4
}
