// The public side of MPS-HQ: /p/{slug} pages (Pages, 2026-11-06), /e/{token}
// shared estimates (build plan Phase 7), /u/{token} upload links (UI pass
// Part 3), /sign/{token} signing links, /apply, the borrower application (Stage 5), and /myhome, the
// borrower's MyHome account (signed in on its own client), /prequal/{name}, a realtor's
// co-branded prequal page, and /partner, the realtor's Partner Center (2026-12-16). main.tsx loads this
// instead of the whole app for those addresses,
// so a visitor's phone downloads only what the page needs. No sign-in, no shell.
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { MyHomePage } from '@/pages/MyHomePage'
import { PartnerPortalPage } from '@/pages/PartnerPortalPage'
import { PublicPrequalPage } from '@/pages/PublicPrequalPage'
import { PublicApplyPage } from '@/pages/PublicApplyPage'
import { PublicEstimatePage } from '@/pages/PublicEstimatePage'
import { PublicPage } from '@/pages/PublicPage'
import { PublicUploadPage } from '@/pages/PublicUploadPage'
import { FEATURES } from '@/lib/features'

// A switched-off page (src/lib/features.ts): its link says so instead of opening, and nothing is loaded.
function PageOff() {
  return <div className="flex min-h-svh items-center justify-center p-6 text-center text-sm text-muted-foreground">This page is no longer available. Please contact your loan officer.</div>
}

const router = createBrowserRouter([
  { path: '/p/:slug', element: FEATURES.pages ? <PublicPage /> : <PageOff /> },
  { path: '/e/:token', element: FEATURES.estimateShares ? <PublicEstimatePage /> : <PageOff /> },
  { path: '/u/:token', element: FEATURES.uploadLinks ? <PublicUploadPage /> : <PageOff /> },
  // Loaded on its own: the PDF reader is large.
  FEATURES.signing ? { path: '/sign/:token', lazy: async () => ({ Component: (await import('@/pages/PublicSignPage')).PublicSignPage }), hydrateFallbackElement: <></> } : { path: '/sign/:token', element: <PageOff /> },
  // With the public page off, only a signed-in MyHome borrower with "New applications" on gets in (the server checks).
  { path: '/apply', element: FEATURES.borrowerApplication ? <PublicApplyPage /> : FEATURES.myHome ? <PublicApplyPage members /> : <PageOff /> },
  { path: '/myhome', element: FEATURES.myHome ? <MyHomePage /> : <PageOff /> },
  { path: '/prequal/:slug', element: FEATURES.partnerCenter ? <PublicPrequalPage /> : <PageOff /> },
  { path: '/partner', element: FEATURES.partnerCenter ? <PartnerPortalPage /> : <PageOff /> },
])

export default function PublicApp() {
  return <RouterProvider router={router} />
}
