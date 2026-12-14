// The borrower portal's drafted messages (Stage 2): the invite with the
// portal link and "your numbers are ready". Built in code, never sent on their
// own: they go to the Action Queue for Connor's click. Texts may carry the
// portal link (Connor, 2026-11-12, his third link exception after shared
// estimates and upload links).

export const portalUrl = (origin: string, token: string) => `${origin.replace(/\/$/, '')}/u/${token}`

/** MyHome's address (they sign in there; no token in it). */
export const myHomeUrl = (origin: string) => `${origin.replace(/\/$/, '')}/myhome`

/** A borrower's personal MyHome link. It opens the login; it doesn't sign anyone in. */
export const inviteUrl = (origin: string, token: string) => `${myHomeUrl(origin)}?invite=${token}`

/** The MyHome invite to paste into a text or email (Connor's words, 2026-12-14). MPS-HQ never sends it. */
export const inviteMessage = (v: { firstName: string; loName: string; url: string; passcode: string }) =>
  `Hi ${v.firstName}, it's ${firstOf(v.loName)} with MPS Mortgage. Here's your MyHome link where you can see your pre-approval, loan estimates and properties: ${v.url}

Your temporary passcode is ${v.passcode}. You'll set your own passcode the first time you log in.`

/**
 * Where "your numbers are ready" points: MyHome once they've signed in to it
 * (an active account), else their portal link, else nowhere (no draft).
 */
export function readyLinkFor(origin: string, v: { myhomeStatus: string | null; portalToken: string | null }): { url: string; myhome: boolean } | null {
  if (v.myhomeStatus === 'active') return { url: myHomeUrl(origin), myhome: true }
  return v.portalToken ? { url: portalUrl(origin, v.portalToken), myhome: false } : null
}

const firstOf = (name: string) => name.split(/\s+/)[0] || name

/** The invite: where to see the loan's status, upload documents and request numbers. */
export function portalInvite(v: { firstName: string; loName: string; url: string; isPurchase: boolean }) {
  const me = firstOf(v.loName)
  const extra = v.isPurchase ? ', see your letters and estimates, and request numbers for a home' : ' and see your letters and estimates'
  const text = `Hi ${v.firstName}, here's your secure loan portal. Check your status, upload documents${extra}: ${v.url} You'll confirm your email to open it. - ${me}`
  const email = [
    `Hi ${v.firstName},`,
    '',
    "Here's your secure loan portal:",
    v.url,
    '',
    'In it you can:',
    '• See where your loan stands',
    '• Upload the documents I need (photos or PDFs)',
    '• Open the letters and estimates I share with you',
    ...(v.isPurchase ? ['• Request a pre-approval letter or payment estimate for a home you like'] : []),
    '',
    "You'll confirm your email address to open it.",
    '',
    'Thanks,',
    v.loName,
  ].join('\n')
  return { text, subject: 'Your loan portal', email }
}

/** "Your numbers for 123 Main St are ready" after a letter or estimate for a requested home is published. */
export function numbersReady(v: { firstName: string; loName: string; url: string; address: string; myhome?: boolean }) {
  const text = `Hi ${v.firstName}, your numbers for ${v.address} are ready. View them here: ${v.url} - ${firstOf(v.loName)}`
  const email = [`Hi ${v.firstName},`, '', `Your numbers for ${v.address} are ready. You can view them in ${v.myhome ? 'MyHome' : 'your loan portal'}:`, v.url, '', 'Let me know if you have any questions.', '', 'Thanks,', v.loName].join('\n')
  return { text, subject: `Your numbers for ${v.address}`, email }
}

/** The application invite: the portal link opened straight on the application (Stage 5). */
export function applicationInvite(v: { firstName: string; loName: string; url: string }) {
  const text = `Hi ${v.firstName}, here's your secure mortgage application. It takes about 10 minutes and saves as you go: ${v.url} You'll confirm your email to open it. - ${firstOf(v.loName)}`
  const email = [`Hi ${v.firstName},`, '', "Here's your secure mortgage application:", v.url, '', 'It takes about 10 minutes and saves as you go, so you can stop and come back. You will confirm your email address to open it, and it never asks for your Social Security number.', '', 'Thanks,', v.loName].join('\n')
  return { text, subject: 'Your mortgage application', email }
}

/** The portal link opened on the application. */
export const applicationUrl = (portalLinkUrl: string) => `${portalLinkUrl}?apply=1`
