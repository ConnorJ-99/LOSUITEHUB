// Adding a client from Connor's phone (mockup, 2026-12-10): a contact card
// shared from the iPhone's Contacts (a .vcf file) or the phone's contact
// picker, read into New Lead's name, phone and email. Nothing is saved here.

export interface PhoneContact {
  firstName: string
  lastName: string
  /** 10 digits when it's a US number, else as typed; '' with none. */
  phone: string
  email: string
}

/** "+1 (214) 555-0100" → "2145550100"; other numbers stay as typed. */
export const cleanPhone = (raw: string) => {
  const d = raw.replace(/\D/g, '')
  if (d.length === 11 && d.startsWith('1')) return d.slice(1)
  if (d.length === 10) return d
  return raw.trim()
}

/** vCard text escapes: "\," "\;" "\n". */
const unescape = (v: string) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim()

/** First word = first name, the rest = last name ("Mary Ann Smith" → Mary / Ann Smith). */
export const splitFullName = (full: string): { firstName: string; lastName: string } => {
  const words = full.trim().split(/\s+/).filter(Boolean)
  return { firstName: words[0] ?? '', lastName: words.slice(1).join(' ') }
}

interface Line {
  name: string
  params: string
  value: string
}

const linesOf = (card: string): Line[] =>
  card
    // Folded lines go back together (a line starting with a space continues the one before).
    .replace(/\r?\n[ \t]/g, '')
    .split(/\r?\n/)
    .map((l) => {
      const at = l.indexOf(':')
      if (at < 0) return null
      const head = l.slice(0, at)
      // "item1.TEL;type=CELL" → TEL with its params
      const [name, ...params] = head.replace(/^item\d+\./i, '').split(';')
      return { name: name.toUpperCase(), params: params.join(';').toUpperCase(), value: l.slice(at + 1) }
    })
    .filter((l): l is Line => l != null)

/** Best of several: the one marked preferred, else a cell / mobile, else the first. */
const pick = (lines: Line[], liked: RegExp) => lines.find((l) => /PREF/.test(l.params)) ?? lines.find((l) => liked.test(l.params)) ?? lines[0]

/** Every contact in a .vcf file (an iPhone can share several in one file). */
export function readVCards(text: string): PhoneContact[] {
  const cards = text.split(/BEGIN:VCARD/i).slice(1)
  return cards
    .map((card) => {
      const lines = linesOf(card)
      const n = lines.find((l) => l.name === 'N')
      const fn = lines.find((l) => l.name === 'FN')
      let firstName = ''
      let lastName = ''
      if (n) {
        const [last = '', first = ''] = n.value.split(';')
        firstName = unescape(first)
        lastName = unescape(last)
      }
      if (!firstName && !lastName && fn) ({ firstName, lastName } = splitFullName(unescape(fn.value)))
      const tels = lines.filter((l) => l.name === 'TEL')
      const emails = lines.filter((l) => l.name === 'EMAIL')
      const tel = tels.length ? pick(tels, /CELL|IPHONE|MOBILE/) : null
      const email = emails.length ? pick(emails, /HOME|INTERNET/) : null
      return {
        firstName,
        lastName,
        phone: tel ? cleanPhone(unescape(tel.value.replace(/^tel:/i, ''))) : '',
        email: email ? unescape(email.value).toLowerCase() : '',
      }
    })
    .filter((c) => c.firstName || c.lastName || c.phone || c.email)
}

/** What the phone's own contact picker returns (navigator.contacts.select). */
export function fromPicker(c: { name?: string[]; tel?: string[]; email?: string[] }): PhoneContact {
  const { firstName, lastName } = splitFullName(c.name?.[0] ?? '')
  return { firstName, lastName, phone: c.tel?.[0] ? cleanPhone(c.tel[0]) : '', email: (c.email?.[0] ?? '').trim().toLowerCase() }
}
