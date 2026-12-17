// The Partner Center on the team's side (Connor, 2026-12-16: "Yes, as planned"):
// the invite message a loan officer copies (MPS-HQ sends nothing), and what a
// realtor's login status says. Pure and tested.

export type PartnerProgram = 'contact' | 'partner_center'
export type PartnerLoginStatus = 'invited' | 'active' | 'off'

export interface PartnerLogin {
  status: PartnerLoginStatus
  mustChange: boolean
  temporaryExpiresAt: string | null
  invitedAt: string
  activatedAt: string | null
  lastSignedInAt: string | null
}

const firstOf = (name: string) => name.trim().split(/\s+/)[0] || name

/** The invite (or new passcode) to paste into a text or email. */
export const partnerInviteMessage = (v: { name: string; loName: string; email: string; portalUrl: string; prequalUrl: string; passcode: string }) =>
  `Hi ${firstOf(v.name)}, it's ${firstOf(v.loName)} with MPS Mortgage. Here's your Partner Center, where you can follow your clients' loans and request pre-approval letters: ${v.portalUrl}

Sign in with ${v.email} and the temporary passcode ${v.passcode} (good for 7 days). You'll pick your own password the first time.

Your co-branded prequal link to share with buyers: ${v.prequalUrl}`

/** One line about the login: "Not invited", "Invited, waiting for first sign-in", "Signed in Dec 3" and so on. */
export function loginLine(program: PartnerProgram, login: PartnerLogin | undefined, today: string, fmt: (iso: string) => string): string {
  if (program !== 'partner_center') return 'Deal contact: not in the Partner Center'
  if (!login) return 'In the Partner Center, no login yet'
  if (login.status === 'off') return 'Login turned off'
  if (login.mustChange) {
    const until = login.temporaryExpiresAt?.slice(0, 10) ?? null
    return until && until < today ? 'Passcode expired before first sign-in' : `Invited, waiting for first sign-in${until ? ` (passcode good until ${fmt(until)})` : ''}`
  }
  return login.lastSignedInAt ? `Active · last signed in ${fmt(login.lastSignedInAt.slice(0, 10))}` : 'Active'
}

export const REQUEST_STATUS = { pending: 'Pending LO review', issued: 'Issued', declined: 'Declined' } as const
