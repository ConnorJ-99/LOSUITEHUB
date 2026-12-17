import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import './index.css'

// The service worker only shows push notifications (public/sw.js); it caches nothing.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // No push on this browser; everything else works.
    })
  })
}

// A tab left open across an update asks for parts of the old version (e.g. the PDF maker), which are gone
// (Connor, 2026-12-15: "Failed to fetch dynamically imported module … render-….js"). Say so, with a Reload button.
// Not reloaded on its own, so nothing typed on the screen is lost without warning.
window.addEventListener('vite:preloadError', () => {
  toast.error('MPS-HQ was updated while this page was open', {
    id: 'stale-version',
    description: 'Reload to get the new version, then try again. Anything already saved is safe.',
    duration: Infinity,
    action: { label: 'Reload', onClick: () => window.location.reload() },
  })
})

// A public page (/p/{slug}), shared estimates (/e/{token}), an upload link (/u/{token}), a signing link (/sign/{token}), /apply, MyHome (/myhome),
// a realtor's co-branded prequal page (/prequal/{name}) or the Partner Center (/partner) loads only the page, not the whole app.
const isPublicPage = /^\/([peu]\/[^/]+|sign\/[^/]+|prequal\/[^/]+|apply|myhome|partner)\/?$/.test(window.location.pathname)
const root = createRoot(document.getElementById('root')!)
void (isPublicPage ? import('./PublicApp.tsx') : import('./App.tsx')).then(({ default: Root }) =>
  root.render(
    <StrictMode>
      <Root />
    </StrictMode>,
  ),
)
