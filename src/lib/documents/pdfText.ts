// Reads a PDF's text in the browser (pdfjs-dist; no AI), page by page and
// line by line, for splitting into guideline passages. Scanned PDFs (images
// only) come back with no text.

import { getDocument, GlobalWorkerOptions, OPS } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { annotationLines, drawnTicks, isScan, looksGarbled, type PdfAnnotation } from './documentPages'
import { linesFromItems, pageSource, type PageLine, type PageSource, type RawItem } from './pageLines'

GlobalWorkerOptions.workerSrc = workerUrl

type Pdf = Awaited<ReturnType<typeof openPdf>>
type Page = Awaited<ReturnType<Pdf['getPage']>>

/** One page's lines of text with their places, in reading order. */
async function linesOnPage(page: Page): Promise<PageLine[]> {
  const viewport = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  return linesFromItems(
    content.items.filter((i) => 'str' in i) as RawItem[],
    { width: viewport.width, height: viewport.height, toPage: (x, y) => viewport.convertToViewportPoint(x, y) },
  )
}

/** Each page's lines of text, in reading order. */
export async function pdfPages(data: ArrayBuffer): Promise<string[][]> {
  const pdf = await openPdf(data)
  const pages: string[][] = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    pages.push((await linesOnPage(page)).map((l) => l[0]))
    page.cleanup()
  }
  await pdf.destroy()
  return pages
}

export interface ReadPage {
  page: number
  source: PageSource
  lines: PageLine[]
}

/** Every page's text with its places, and which pages are pictures (for the AI) or blank. No AI here. */
export async function readPdfPages(data: ArrayBuffer): Promise<ReadPage[]> {
  const pdf = await openPdf(data)
  const pages: ReadPage[] = []
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n)
      const lines = await linesOnPage(page)
      // Only pages with little text are looked at more closely.
      const little = lines.reduce((c, l) => c + l[0].length, 0) < 80
      const source = await pageSource(lines, little && (await hasImage(page)), () => hasInk(page))
      pages.push({ page: n, source, lines: source === 'pdf' ? lines : [] })
      page.cleanup()
    }
  } finally {
    await pdf.destroy()
  }
  return pages
}

/**
 * Every page of a borrower's document (step 7): its own text plus what was
 * typed into its form boxes, and which pages are pictures for the AI. A scan
 * with hidden text or only a stamp on it, or a page whose letters didn't come through,
 * counts as a picture. No AI here.
 */
export async function readDocumentPages(data: ArrayBuffer): Promise<ReadPage[]> {
  const pdf = await openPdf(data)
  const pages: ReadPage[] = []
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n)
      const viewport = page.getViewport({ scale: 1 })
      const own = await linesOnPage(page)
      const frame = { width: viewport.width, height: viewport.height, toPage: (x: number, y: number) => viewport.convertToViewportPoint(x, y) }
      const { fnArray, argsArray } = await page.getOperatorList()
      const lines = [...own, ...annotationLines((await page.getAnnotations()) as PdfAnnotation[], frame), ...drawnTicks(fnArray, argsArray, frame, DRAW_OPS)]
      const [x1, y1, x2, y2] = page.view
      const scan = looksGarbled(own) || isScan(fnArray, argsArray, Math.abs((x2 - x1) * (y2 - y1)), own.reduce((c, l) => c + l[0].length, 0), DRAW_OPS)
      const source = scan ? 'unread' : await pageSource(lines, fnArray.some((f) => DRAW_OPS.images.includes(f)), () => hasInk(page))
      pages.push({ page: n, source, lines: source === 'pdf' ? lines : [] })
      page.cleanup()
    }
  } finally {
    await pdf.destroy()
  }
  return pages
}

const DRAW_OPS = {
  save: OPS.save,
  restore: OPS.restore,
  transform: OPS.transform,
  formBegin: OPS.paintFormXObjectBegin,
  formEnd: OPS.paintFormXObjectEnd,
  textMode: OPS.setTextRenderingMode,
  showText: [OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText],
  images: [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject],
  path: OPS.constructPath,
  fills: [OPS.fill, OPS.eoFill],
}

/** A photo as a picture for the AI to read (JPEG, base64 with no prefix), its long side at most 2,000 pixels. */
export async function photoImage(photo: Blob): Promise<string> {
  const bitmap = await createImageBitmap(photo).catch(() => {
    throw new Error("This photo can't be opened here. Save it as a JPG, PNG or PDF and upload that.")
  })
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')!
  // A see-through PNG would turn black as a JPEG.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
}

async function hasImage(page: Page): Promise<boolean> {
  const { fnArray } = await page.getOperatorList()
  const images: number[] = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]
  return fnArray.some((f) => images.includes(f))
}

/** Draws a page on a new canvas with its long side this many pixels. */
async function pageCanvas(page: Page, longSide: number): Promise<HTMLCanvasElement> {
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: longSide / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise
  return canvas
}

/** Whether anything is drawn on a page (more than a few specks). */
async function hasInk(page: Page): Promise<boolean> {
  const canvas = await pageCanvas(page, 300)
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
  let dark = 0
  for (let i = 0; i < data.length; i += 4) if (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235) dark++
  return dark > 20
}

/** A page as a picture for the AI to read (JPEG, base64 with no prefix). */
export async function pageImage(pdf: Pdf, n: number): Promise<string> {
  const page = await pdf.getPage(n)
  const canvas = await pageCanvas(page, 2000)
  page.cleanup()
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
}

/** SHA-256 of a file, as hex (catches the same file uploaded twice). */
export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** How many pages a PDF has. */
export async function pdfPageCount(data: ArrayBuffer): Promise<number> {
  const pdf = await getDocument({ data: new Uint8Array(data) }).promise
  return pdf.numPages
}

/** Draws a PDF's first page onto a canvas, sized to the given CSS width (for previews that work in every browser). */
export async function drawFirstPage(url: string, canvas: HTMLCanvasElement, cssWidth: number): Promise<void> {
  const pdf = await getDocument(url).promise
  const page = await pdf.getPage(1)
  const ratio = window.devicePixelRatio || 1
  const viewport = page.getViewport({ scale: (cssWidth / page.getViewport({ scale: 1 }).width) * ratio })
  canvas.width = viewport.width
  canvas.height = viewport.height
  canvas.style.width = `${cssWidth}px`
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise
}

/** Opens a PDF for showing it on screen (the Income tab's document review). Call destroy() when done. */
export function openPdf(data: ArrayBuffer) {
  return getDocument({ data: new Uint8Array(data) }).promise
}
