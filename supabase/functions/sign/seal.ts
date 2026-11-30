// Makes the signed PDF: puts each signature, initials, date and name on the
// frozen document and adds a certificate page. No imports: the function passes
// pdf-lib in, and the tests do too.

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface SealField {
  kind: 'signature' | 'initials' | 'date' | 'name'
  page: number
  x: number
  y: number
  w: number
  h: number
}

export interface SealSigner {
  name: string
  email: string
  signature: Uint8Array
  initials: Uint8Array | null
  how: string
  /** Already worded for the page. */
  signedDate: string
  lines: string[]
  fields: SealField[]
}

export interface SealInput {
  title: string
  requestId: string
  sourceSha256: string
  company: string
  completedOn: string
  events: string[]
  signers: SealSigner[]
}

/** Text the built-in PDF fonts can write: accents they have stay, the rest is spelled plainly. */
export function plain(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[  \t]/g, ' ')
    .replace(/[^\x20-\x7e¡-ÿ]/g, (c) => c.normalize('NFKD').replace(/[^\x20-\x7e¡-ÿ]/g, '') || '?')
}

/** Where a box's bottom-left corner is in the PDF's own coordinates, for a page shown turned by `rotation`. */
export function corner(f: { x: number; y: number; h: number }, box: { x: number; y: number; width: number; height: number }, rotation: number): { x: number; y: number } {
  const u = f.x
  const v = f.y + f.h
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: box.x + v * box.width, y: box.y + u * box.height }
    case 180:
      return { x: box.x + (1 - u) * box.width, y: box.y + v * box.height }
    case 270:
      return { x: box.x + (1 - v) * box.width, y: box.y + (1 - u) * box.height }
    default:
      return { x: box.x + u * box.width, y: box.y + (1 - v) * box.height }
  }
}

/** Breaks text into lines that fit; a word longer than the line is cut. */
export function wrap(text: string, font: any, size: number, width: number): string[] {
  const out: string[] = []
  let line = ''
  for (const word of plain(text).split(/ +/)) {
    let rest = word
    const next = line ? `${line} ${rest}` : rest
    if (font.widthOfTextAtSize(next, size) <= width) {
      line = next
      continue
    }
    if (line) out.push(line)
    while (font.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
      let n = rest.length - 1
      while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), size) > width) n--
      out.push(rest.slice(0, n))
      rest = rest.slice(n)
    }
    line = rest
  }
  if (line || !out.length) out.push(line)
  return out
}

export async function sealPdf(lib: any, source: Uint8Array, v: SealInput): Promise<Uint8Array> {
  const pdf = await lib.PDFDocument.load(source, { updateMetadata: false })
  const font = await pdf.embedFont(lib.StandardFonts.Helvetica)
  const bold = await pdf.embedFont(lib.StandardFonts.HelveticaBold)
  const ink = lib.rgb(0.05, 0.11, 0.21)
  const grey = lib.rgb(0.35, 0.4, 0.47)
  const pages = pdf.getPages()

  // A form's filled-in boxes become plain text, so nobody can type over them afterward.
  try {
    const form = pdf.getForm()
    if (form.getFields().length) form.flatten()
  } catch {
    // An unusual form: left as it was.
  }

  for (const s of v.signers) {
    const sig = await pdf.embedPng(s.signature)
    const ini = s.initials ? await pdf.embedPng(s.initials) : null
    for (const f of s.fields) {
      const page = pages[f.page - 1]
      const box = page.getCropBox()
      const turn = ((page.getRotation().angle % 360) + 360) % 360
      const sideways = turn === 90 || turn === 270
      const shown = { w: sideways ? box.height : box.width, h: sideways ? box.width : box.height }
      const [w, h] = [f.w * shown.w, f.h * shown.h]
      // Sits at (dx, dy) inside the box, measured from its bottom-left as shown.
      const at = (dx: number, dy: number) => corner({ x: f.x + dx / shown.w, y: f.y - dy / shown.h, h: f.h }, box, turn)
      const image = f.kind === 'signature' ? sig : f.kind === 'initials' ? ini : null
      if (image) {
        const k = Math.min(w / image.width, h / image.height)
        page.drawImage(image, { ...at(0, (h - image.height * k) / 2), width: image.width * k, height: image.height * k, rotate: lib.degrees(turn) })
      } else if (f.kind === 'date' || f.kind === 'name') {
        const text = plain(f.kind === 'date' ? s.signedDate : s.name)
        let size = Math.min(12, h * 0.75)
        while (size > 4 && font.widthOfTextAtSize(text, size) > w) size -= 0.5
        page.drawText(text, { ...at(0, Math.max(1, (h - size) / 2 + size * 0.12)), size, font, color: ink, rotate: lib.degrees(turn) })
      }
    }
  }

  // The certificate.
  const [W, H, M] = [612, 792, 48]
  let page = pdf.addPage([W, H])
  let y = H - M
  const need = (h: number) => {
    if (y - h < M) {
      page = pdf.addPage([W, H])
      y = H - M
    }
  }
  const write = (text: string, o: { size?: number; f?: any; color?: any; indent?: number; gap?: number } = {}) => {
    const size = o.size ?? 9
    for (const l of wrap(text, o.f ?? font, size, W - 2 * M - (o.indent ?? 0))) {
      need(size + 4)
      y -= size + 3
      page.drawText(l, { x: M + (o.indent ?? 0), y, size, font: o.f ?? font, color: o.color ?? ink })
    }
    y -= o.gap ?? 0
  }
  write('Signature certificate', { size: 18, f: bold, gap: 4 })
  write(v.company, { color: grey, gap: 10 })
  write(v.title, { size: 12, f: bold, gap: 3 })
  write(`Document ID: ${v.requestId}`)
  write(`Fingerprint (SHA-256) of the document as it was sent: ${v.sourceSha256}`)
  write(`Completed: ${v.completedOn}`, { gap: 10 })
  for (const s of v.signers) {
    need(110)
    write(s.name, { size: 11, f: bold })
    write(s.email, { color: grey })
    const img = await pdf.embedPng(s.signature)
    const k = Math.min(150 / img.width, 36 / img.height)
    need(44)
    y -= 40
    page.drawImage(img, { x: M, y, width: img.width * k, height: img.height * k })
    y -= 2
    for (const l of s.lines) write(l)
    y -= 10
  }
  need(40)
  write('What happened', { size: 11, f: bold, gap: 2 })
  for (const e of v.events) write(e, { size: 8 })
  y -= 8
  write('Each person signed through their own private link after confirming the email address shown above and agreeing to sign electronically. Times are US Central.', { size: 8, color: grey })
  return pdf.save({ useObjectStreams: false })
}
