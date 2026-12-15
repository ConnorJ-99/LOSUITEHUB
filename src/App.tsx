import type { ReactNode } from 'react'
import { createBrowserRouter, Navigate } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { AppShell } from '@/components/layout/AppShell'
import { ConfirmHost } from '@/components/shared/ConfirmDialog'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/api/client'
import { AuthProvider } from '@/lib/auth/AuthProvider'
import { useAuth } from '@/lib/auth/context'
import { ComponentLibraryPage } from '@/pages/ComponentLibraryPage'
import { ContactsPage } from '@/pages/ContactsPage'
import { ClosedLoansPage } from '@/pages/ClosedLoansPage'
import { ReportsPage } from '@/pages/ReportsPage'
import { TodayPage } from '@/pages/TodayPage'
import { LoanFileGalleryPage } from '@/pages/LoanFileGalleryPage'
import { LendersPage } from '@/pages/LendersPage'
import { QuickLinksPage } from '@/pages/QuickLinksPage'
import { LoanPage } from '@/pages/LoanPage'
import { IntakePage } from '@/pages/IntakePage'
import { MatrixImportPage } from '@/pages/MatrixImportPage'
import { ProductUpdatePage } from '@/pages/ProductUpdatePage'
import { NurtureDashboardPage } from '@/pages/NurtureDashboardPage'
import { LoginPage } from '@/pages/LoginPage'
import { PipelinePage } from '@/pages/PipelinePage'
import { ClosingCalendarPage } from '@/pages/ClosingCalendarPage'
import { AssistantPage } from '@/pages/AssistantPage'
import { InboxPage } from '@/pages/InboxPage'
import { PipelineHomePage } from '@/pages/PipelineHomePage'
import { PartnersPage } from '@/pages/PartnersPage'
import { PageBuilderPage } from '@/pages/PageBuilderPage'
import { PagesPage } from '@/pages/PagesPage'
import { NewOpenHousePage } from '@/pages/NewOpenHousePage'
import { PageSubmissionsPage } from '@/pages/PageSubmissionsPage'
import { PublicPage } from '@/pages/PublicPage'
import { ProductSearchPage } from '@/pages/ProductSearchPage'
import { EstimatesPage, QuickQuoteRedirect } from '@/pages/EstimatesPage'
import { RefiBenchmarksPage } from '@/pages/RefiBenchmarksPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { AgentStudioPage } from '@/pages/AgentStudioPage'
import { MediaPage } from '@/pages/MediaPage'
import { ComingSoonPage } from '@/pages/ComingSoonPage'
import { BotIcon, ImageIcon } from 'lucide-react'
import { FEATURES } from '@/lib/features'

/** Shows the sign-in page until there's a session, then the app shell (team logins only). */
function AuthGate() {
  const { state } = useAuth()
  if (state.status === 'loading') {
    return <div className="flex min-h-svh items-center justify-center text-sm text-muted-foreground">Loading…</div>
  }
  if (state.status === 'signedOut') return <LoginPage />
  // A login with no team membership (a borrower's MyHome login, or one not added to the team yet) never reaches the app.
  if (state.status === 'signedIn' && !state.user.organizationId) return <NotOnTeam />
  return <AppShell user={state.user} preview={state.status === 'preview'} />
}

function NotOnTeam() {
  const { signOut } = useAuth()
  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm space-y-3 rounded-xl border bg-card p-6 text-center shadow-soft">
        <h1 className="text-lg font-bold tracking-tight">{FEATURES.myHome ? 'This is a MyHome account' : 'This login is not on the team'}</h1>
        <p className="text-sm text-muted-foreground">MPS-HQ is for the MPS Mortgage team. {FEATURES.myHome ? 'To see your loan, go to MyHome.' : 'For your loan, please contact your loan officer.'}</p>
        {FEATURES.myHome && (
          <a href="/myhome" className="flex h-10 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
            Go to MyHome
          </a>
        )}
        <button type="button" onClick={() => void signOut()} className="text-sm font-medium text-primary underline">
          Sign out
        </button>
        <p className="text-xs text-muted-foreground">On the team? Ask an owner or admin to add this login in Settings → Team & roles.</p>
      </div>
    </div>
  )
}

// A switched-off feature's address goes home: the Pipeline, or Today when it's on (src/lib/features.ts).
const offOr = (on: boolean, element: ReactNode) => (on ? element : <Navigate to="/" replace />)

const router = createBrowserRouter([
  // Public pages need no sign-in (main.tsx normally loads PublicApp for these).
  { path: 'p/:slug', element: offOr(FEATURES.pages, <PublicPage />) },
  {
    element: <AuthGate />,
    children: [
      { index: true, element: FEATURES.today ? <TodayPage /> : <Navigate to="/pipeline" replace /> },
      { path: 'inbox', element: offOr(FEATURES.inbox, <InboxPage />) },
      { path: 'pipeline', element: <PipelineHomePage /> },
      // The old boards by loan type: the one pipeline with that type picked (Connor's design, 2026-12-14).
      { path: 'pipeline/purchase', element: <Navigate to="/pipeline?type=purchase" replace /> },
      { path: 'pipeline/refinance', element: <Navigate to="/pipeline?type=refinance" replace /> },
      { path: 'pipeline/heloc', element: <Navigate to="/pipeline?type=heloc" replace /> },
      { path: 'pipeline/closings', element: <ClosingCalendarPage /> },
      { path: 'nurture', element: offOr(FEATURES.nurtureAutomation, <NurtureDashboardPage />) },
      { path: 'pipeline/:pipelineId', element: <PipelinePage /> },
      { path: 'contacts', element: FEATURES.contactsList ? <ContactsPage /> : <Navigate to="/closed-loans" replace /> },
      { path: 'closed-loans', element: <ClosedLoansPage /> },
      { path: 'partners', element: offOr(FEATURES.partnerCenter, <PartnersPage />) },
      { path: 'pages', element: offOr(FEATURES.pages, <PagesPage />) },
      { path: 'pages/open-house/new', element: offOr(FEATURES.pages, <NewOpenHousePage />) },
      { path: 'pages/:pageId', element: offOr(FEATURES.pages, <PageBuilderPage />) },
      { path: 'pages/:pageId/submissions', element: offOr(FEATURES.pages, <PageSubmissionsPage />) },
      { path: 'assistant', element: offOr(FEATURES.assistant, <AssistantPage />) },
      { path: 'loans/:loanId', element: <LoanPage /> },
      { path: 'loans/:loanId/intake', element: offOr(FEATURES.intakeInterview, <IntakePage />) },
      { path: 'product-search', element: <ProductSearchPage /> },
      // Estimate, Quick quote and Comparison in one tool (Connor, 2026-12-14); old Quick Quote links open it there.
      { path: 'estimates', element: <EstimatesPage /> },
      { path: 'quick-quote', element: <QuickQuoteRedirect /> },
      { path: 'quick-links', element: offOr(FEATURES.quickLinks, <QuickLinksPage />) },
      { path: 'admin/lenders', element: <LendersPage /> },
      { path: 'admin/lenders/imports/:importId', element: <MatrixImportPage /> },
      { path: 'admin/lenders/updates/:updateId', element: <ProductUpdatePage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'closed-register', element: <Navigate to="/reports?tab=register" replace /> },
      { path: 'admin/metrics', element: <Navigate to="/reports?tab=production" replace /> },
      { path: 'refi-watch/benchmarks', element: offOr(FEATURES.refiWatch, <RefiBenchmarksPage />) },
      // Agent Studio and Media: "Coming soon" until the agentStudio switch is on (Connor, 2026-12-15).
      {
        path: 'agent-studio',
        element: FEATURES.agentStudio ? <AgentStudioPage /> : <ComingSoonPage title="Agent Studio" icon={BotIcon} text="Your own AI agents at work in a 3D office, with their tasks and messages beside them." />,
      },
      {
        path: 'media',
        element: FEATURES.agentStudio ? <MediaPage /> : <ComingSoonPage title="Media" icon={ImageIcon} text="The posts, pictures and videos your agents make, ready for you to approve, edit or send back." />,
      },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'dev/components', element: <ComponentLibraryPage /> },
      { path: 'dev/loan-file', element: <LoanFileGalleryPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider delayDuration={300}>
          <RouterProvider router={router} />
          {/* An × on every message, so one that stays (the timer pauses while the pointer is over it) can be closed. */}
          <Toaster position="bottom-right" closeButton duration={5000} />
          <ConfirmHost />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}
