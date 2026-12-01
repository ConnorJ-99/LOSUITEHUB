// Signing documents (Connor, 2026-11-30; docs/plans/conditions-info-signing.md,
// Stage 3): the rules the `sign` Edge Function, the window that sends one, the
// public signing page and the tests share. Pure, with no imports.

export type FieldKind = 'signature' | 'initials' | 'date' | 'name'

/** A box on a page: fractions of the page as it's shown, from the top left. */
export interface SignBox {
  kind: FieldKind
  page: number
  x: number
  y: number
  w: number
  h: number
}

export interface SignerInput {
  name: string
  email: string
  contactId: string | null
  fields: SignBox[]
}

export type SignStatus = 'sent' | 'completed' | 'declined' | 'voided'

export const MAX_SIGNERS = 6
export const MAX_FIELDS = 60
export const MAX_PAGES = 30
export const MAX_SIGN_BYTES = 5 * 1024 * 1024
export const LINK_DAYS = 14
export const SESSION_HOURS = 24
export const WRONG_EMAIL_LIMIT = 5
/** A drawn or typed signature is a small PNG made by the page. */
export const MAX_PNG_BYTES = 120_000

/** The size a new box starts at (fractions of a letter page). */
export const FIELD_SIZE: Record<FieldKind, { w: number; h: number }> = { signature: { w: 0.28, h: 0.05 }, initials: { w: 0.09, h: 0.04 }, date: { w: 0.16, h: 0.025 }, name: { w: 0.26, h: 0.025 } }
export const FIELD_LABEL: Record<FieldKind, string> = { signature: 'Signature', initials: 'Initials', date: 'Date signed', name: 'Printed name' }

/**
 * What someone agrees to before signing. The version is saved with their
 * signature; change it whenever a word changes. Subject to Connor's
 * compliance review.
 */
export const CONSENT_VERSION = 'sign-consent-2'
export const CONSENT_TEXT = [
  'You are being asked to sign this document electronically. Your electronic signature has the same effect as signing on paper.',
  'You can ask for a paper copy at no cost, or choose to sign on paper instead, by contacting your loan officer before you sign. You can also decline here.',
  'To sign and keep a copy you need a device with internet access, a current web browser, a way to open PDF files, and the email address your loan officer has for you. If your email changes, tell your loan officer.',
  'You can change your mind about signing electronically at any time before you finish by closing this page or declining. This agreement covers only this document.',
]
export const CONSENT_AGREE = 'I agree to sign this document electronically, and I can open and read it here.'

export const normEmail = (e: unknown) => (typeof e === 'string' ? e.trim().toLowerCase() : '')
export const emailOk = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 200

const inPage = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1

/** Why these signers and boxes can't go out, or null. */
export function signersProblem(signers: SignerInput[], pages: number): string | null {
  if (!signers.length) return 'Add at least one signer.'
  if (signers.length > MAX_SIGNERS) return `A document can have up to ${MAX_SIGNERS} signers.`
  for (const s of signers) {
    const name = typeof s.name === 'string' ? s.name.trim() : ''
    if (name.length < 2 || name.length > 100) return "Type each signer's name."
    if (!emailOk(normEmail(s.email))) return `Type ${name}'s email.`
    if (!Array.isArray(s.fields) || !s.fields.some((f) => f.kind === 'signature')) return `Give ${name} a place to sign.`
    for (const f of s.fields) {
      if (!(f.kind in FIELD_LABEL) || !Number.isInteger(f.page) || f.page < 1 || f.page > pages) return 'One of the boxes is not on a page.'
      if (![f.x, f.y, f.w, f.h].every(inPage) || f.w < 0.01 || f.h < 0.008 || f.x + f.w > 1.0001 || f.y + f.h > 1.0001) return 'One of the boxes is off the page.'
    }
  }
  const keys = signers.map((s) => `${s.name.trim().toLowerCase()}|${normEmail(s.email)}`)
  if (new Set(keys).size !== keys.length) return 'The same person is listed twice. Put all their boxes under one signer.'
  if (signers.reduce((n, s) => n + s.fields.length, 0) > MAX_FIELDS) return `A document can have up to ${MAX_FIELDS} boxes.`
  return null
}

/** Why this file can't be signed, or null. Checked before the PDF is opened. */
export function pdfProblem(bytes: Uint8Array): string | null {
  if (bytes.length > MAX_SIGN_BYTES) return 'That PDF is over 5 MB. Try a smaller one.'
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(Math.max(0, from), to))
  if (!text(0, 1024).includes('%PDF-')) return 'Only PDFs can be signed.'
  for (let at = 0; at < bytes.length; at += 30_000) if (text(at, Math.min(bytes.length, at + 30_020)).includes('/ByteRange')) return 'That PDF already has a digital signature in it. Print it to a new PDF first.'
  return null
}

/** The PNG's bytes when it's a small, real PNG (as a data URL); null otherwise. */
export function pngOf(dataUrl: unknown): Uint8Array | null {
  if (typeof dataUrl !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(dataUrl) || dataUrl.length > MAX_PNG_BYTES * 1.4) return null
  let bytes: Uint8Array
  try {
    bytes = Uint8Array.from(atob(dataUrl.slice(22)), (c) => c.charCodeAt(0))
  } catch {
    return null
  }
  const magic = [137, 80, 78, 71, 13, 10, 26, 10]
  if (bytes.length < 60 || bytes.length > MAX_PNG_BYTES || magic.some((b, i) => bytes[i] !== b)) return null
  const size = (at: number) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0
  const [w, h] = [size(16), size(20)]
  return w >= 10 && h >= 10 && w <= 1000 && h <= 400 ? bytes : null
}

export type LinkState = 'open' | 'signed' | 'completed' | 'declined' | 'voided' | 'expired'

/** Where someone's link stands. A finished document still opens (to download their copy) until the link expires. */
export function linkState(v: { status: SignStatus; expiresAt: string; signedAt: string | null }, now: Date): LinkState {
  if (v.status === 'voided') return 'voided'
  if (v.status === 'declined') return 'declined'
  if (Date.parse(v.expiresAt) <= now.getTime()) return 'expired'
  if (v.status === 'completed') return 'completed'
  return v.signedAt ? 'signed' : 'open'
}

export const CLOSED_TEXT: Record<'declined' | 'voided' | 'expired', string> = {
  declined: 'This document was declined, so it can no longer be signed.',
  voided: 'This document is no longer out for signature.',
  expired: 'This link has expired. Ask your loan officer for a new one.',
}

/** How someone got to the document: their private link, or signed in to MyHome. */
export type SignVia = 'link' | 'myhome'

/** The certificate's words for it. */
export const VIA_TEXT: Record<SignVia, string> = {
  link: 'Opened through their private link after confirming this email address',
  myhome: 'Signed in to their MyHome account (email and MyHome code), then confirmed this email address again',
}

const words = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/**
 * Is this signer the MyHome person? The email typed for them must be their
 * MyHome email, and the name typed must have their name in it: two people on a
 * file can share an email, and neither sees the other's documents.
 */
export function isMyHomeSigner(person: { name: string; email: string | null }, signer: { name: string; email: string }): boolean {
  const email = normEmail(person.email)
  const mine = words(person.name)
  const typed = words(signer.name)
  return !!email && email === normEmail(signer.email) && mine.length > 0 && mine.every((w) => typed.includes(w))
}

/** A document to sign (or download) in MyHome. */
export interface MyHomeSignItem {
  signerId: string
  title: string
  state: 'open' | 'signed' | 'completed'
}

export const signUrl = (origin: string, token: string) => `${origin.replace(/\/$/, '')}/sign/${token}`

/** The draft text and email carrying someone's link (Connor, 2026-11-30: signing links may go in texts; he presses Send). */
export function signMessages(v: { firstName: string; loName: string; title: string; url: string }) {
  const me = v.loName.split(/\s+/)[0] || v.loName
  return {
    text: `Hi ${v.firstName}, I have a document for you to sign: ${v.title}. Here's your link: ${v.url} You'll confirm your email to open it. - ${me}`,
    subject: `Please sign: ${v.title}`,
    email: [`Hi ${v.firstName},`, '', `I have a document for you to sign: ${v.title}`, '', 'This link is just for you:', v.url, '', "You'll confirm your email to open it. It takes a minute on your phone or computer.", '', 'Thanks,', v.loName].join('\n'),
  }
}

/** "November 30, 2026 at 4:05 PM CST": times on the page and the certificate are Central. */
export const centralTime = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
export const centralDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: '2-digit', day: '2-digit', year: 'numeric' })

/** What the signing page gets once the email matches. */
export interface SignView {
  title: string
  state: LinkState
  signerName: string
  from: { name: string; nmls: string | null; phone: string | null; email: string | null }
  consented: boolean
  fields: SignBox[]
  people: { name: string; you: boolean; signed: boolean }[]
  /** Five-minute links. */
  documentUrl: string | null
  signedUrl: string | null
}
