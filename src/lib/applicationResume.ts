// The application's resume code on this device (/apply; MyHome's "Start
// something new" leaves one here too). Private browsing can refuse it.
const RESUME_KEY = 'mps-application-resume'

export function readResume(): string | null {
  try {
    return localStorage.getItem(RESUME_KEY)
  } catch {
    return null
  }
}

/** Saves it (null clears it). False when the browser refused. */
export function writeResume(v: string | null): boolean {
  try {
    if (v) localStorage.setItem(RESUME_KEY, v)
    else localStorage.removeItem(RESUME_KEY)
    return true
  } catch {
    return false
  }
}
