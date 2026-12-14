/**
 * The address borrowers and partners can open (Connor, 2026-12-13). The same
 * app also answers on other vercel.app addresses that ask for a Vercel login
 * or have no database, so a link copied there must not use that address.
 */
export const PUBLIC_SITE = 'https://losuitehub-qovh.vercel.app'

/** The address for links people are sent: any vercel.app address becomes the public one; our own domain or a local computer keeps its own. */
export function publicOrigin(current: string): string {
  try {
    return new URL(current).hostname.endsWith('.vercel.app') ? PUBLIC_SITE : current
  } catch {
    return PUBLIC_SITE
  }
}

/** `publicOrigin` for the address open now. Use this, never window.location.origin, in any link that leaves MPS-HQ. */
export const siteOrigin = () => publicOrigin(window.location.origin)
