// What the three MyHome sections show (MyHome v2, Connor 2026-12-14). Pure and
// tested. The server already left out anything that isn't shared or isn't on.
import type { MyHomeDocument, MyHomeProperty } from '../../../supabase/functions/myhome/access'

const STATUS: Record<string, string> = { interested: 'Considering', offer_made: 'Offer made', under_contract: 'Under contract' }

/** The chip on a home: where it stands, or "This loan" for the home being refinanced. */
export const propertyStatus = (p: Pick<MyHomeProperty, 'status'>) => STATUS[p.status] ?? 'This loan'

/** The letters and estimates tied to one home, newest first. */
export const documentsFor = (p: Pick<MyHomeProperty, 'id'>, documents: MyHomeDocument[]) =>
  documents.filter((d) => d.propertyId === p.id).sort((a, b) => b.sharedAt.localeCompare(a.sharedAt))

/** A letter is good through its last day. */
export const isExpired = (d: Pick<MyHomeDocument, 'expiresOn'>, today: string) => !!d.expiresOn && d.expiresOn.slice(0, 10) < today

/** "Fort Worth, TX 76107" with whatever is on file. */
export const cityLine = (p: Pick<MyHomeProperty, 'city' | 'state' | 'zip'>) => [p.city, [p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')
