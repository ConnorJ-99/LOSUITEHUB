// A letter typed in MPS HQ, made into a PDF with a signature line for each
// signer, and where those lines are (signing, Connor 2026-11-30). pdf-lib
// loads only when one is made.

import { plain, wrap } from '../../../supabase/functions/sign/seal'
import type { SignBox } from '../../../supabase/functions/sign/rules'

export interface LetterInput {
  /** "November 30, 2026". */
  date: string
  title: string
  /** "RE: …" line; blank = none. */
  re: string
  body: string
  signers: string[]
}

export interface Letter {
  bytes: Uint8Array
  /** Each signer's boxes, in their order. */
  boxes: SignBox[][]
}

export async function makeLetter(v: LetterInput): Promise<Letter> {
  const lib = await import('pdf-lib')
  const pdf = await lib.PDFDocument.create()
  const font = await pdf.embedFont(lib.StandardFonts.Helvetica)
  const bold = await pdf.embedFont(lib.StandardFonts.HelveticaBold)
  const [W, H, M, SIZE, LEAD] = [612, 792, 72, 11, 15]
  const line = lib.rgb(0.3, 0.35, 0.4)
  let page = pdf.addPage([W, H])
  let y = H - M
  const room = (h: number) => {
    if (y - h >= M) return
    page = pdf.addPage([W, H])
    y = H - M
  }
  const write = (text: string, f = font, size = SIZE) => {
    for (const l of wrap(text, f, size, W - 2 * M)) {
      room(LEAD)
      y -= LEAD
      page.drawText(l, { x: M, y, size, font: f })
    }
  }
  write(v.date)
  y -= LEAD
  write(v.title, bold, 13)
  if (v.re.trim()) write(`RE: ${v.re.trim()}`)
  y -= LEAD
  for (const para of v.body.replace(/\r/g, '').split('\n')) {
    if (para.trim()) write(para.trim())
    else y -= LEAD * 0.7
  }
  y -= LEAD
  const boxes: SignBox[][] = []
  for (const name of v.signers) {
    room(74)
    y -= 46
    const n = pdf.getPageCount()
    page.drawLine({ start: { x: M, y }, end: { x: M + 250, y }, thickness: 0.7, color: line })
    page.drawLine({ start: { x: M + 290, y }, end: { x: M + 420, y }, thickness: 0.7, color: line })
    page.drawText(plain(name), { x: M, y: y - 13, size: 9, font, color: line })
    page.drawText('Date', { x: M + 290, y: y - 13, size: 9, font, color: line })
    boxes.push([
      { kind: 'signature', page: n, x: M / W, y: (H - y - 42) / H, w: 250 / W, h: 40 / H },
      { kind: 'date', page: n, x: (M + 290) / W, y: (H - y - 20) / H, w: 130 / W, h: 18 / H },
    ])
    y -= 24
  }
  return { bytes: await pdf.save(), boxes }
}
