import { useState } from 'react'
import { Outlet, useLocation } from 'react-router'
import { MenuIcon, TriangleAlertIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { NewLeadContext, type NewLeadPreset } from '@/components/leads/new-lead-context'
import { NewLeadDialog } from '@/components/leads/NewLeadDialog'
import { useNewMessageAlerts } from '@/components/messages/useNewMessageAlerts'
import { FileTextsHost } from '@/components/messaging/FileTextsHost'
import { GuideViewerHost } from '@/components/guides/GuideViewer'
import { MobileAssistantButton } from '@/components/assistant/FileAssistant'
import { FEATURES } from '@/lib/features'
import { NotificationsBell } from '@/components/notifications/NotificationsBell'
import { useMessagesLive } from '@/lib/api/messages'
import { useNotificationsLive } from '@/lib/api/notifications'
import type { CurrentUser } from '@/lib/auth/context'
import { BrandMark } from './BrandMark'
import { Sidebar } from './Sidebar'

/** The GHL message pop-ups and live updates; only while the Inbox is on (LOS cleanup, 2026-12-10). */
function MessageWatchers() {
  // A pop-up for each text or email that comes in while LOSuite is open.
  useNewMessageAlerts()
  // Message lists, unread counts and pop-ups update the moment a message is saved.
  useMessagesLive()
  return null
}

const COLLAPSED_KEY = 'losuite.sidebarCollapsed'

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function writeCollapsed(value: boolean) {
  try {
    localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0')
  } catch {
    // Storage blocked (private window etc.): the sidebar just won't remember.
  }
}

export function AppShell({ user, preview }: { user: CurrentUser; preview: boolean }) {
  const [saved, setSaved] = useState(readCollapsed)
  const { pathname } = useLocation()
  // Every page fills the screen (Connor, 2026-12-01); Today stops at 1,600px.
  const loanId = /^\/loans\/([^/]+)/.exec(pathname)?.[1] ?? null
  // On a borrower's file the menu starts closed, every time one is opened. Opening it there is for that file only.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const collapsed = loanId ? openOn !== loanId : saved
  if (openOn && openOn !== loanId) setOpenOn(null)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [newLeadOpen, setNewLeadOpen] = useState(false)
  const [newLeadPreset, setNewLeadPreset] = useState<NewLeadPreset | null>(null)
  // The bell's count and list update the moment a notification is made.
  useNotificationsLive()

  const toggleCollapsed = () => {
    if (loanId) return setOpenOn((id) => (id === loanId ? null : loanId))
    setSaved(!saved)
    writeCollapsed(!saved)
  }

  return (
    <NewLeadContext.Provider value={{ openNewLead: (preset) => (setNewLeadPreset(preset ?? null), setNewLeadOpen(true)) }}>
      <div className="flex min-h-svh">
        {/* Desktop sidebar */}
        <div
          className={cn(
            'sticky top-0 hidden h-svh shrink-0 transition-[width] duration-200 md:block',
            collapsed ? 'w-16' : 'w-[220px]',
          )}
        >
          <Sidebar user={user} collapsed={collapsed} onToggleCollapsed={toggleCollapsed} />
        </div>

        {/* Mobile drawer */}
        {mobileOpen && (
          <div className="fixed inset-0 z-40 md:hidden">
            <button
              type="button"
              aria-label="Close menu"
              className="absolute inset-0 bg-black/30"
              onClick={() => setMobileOpen(false)}
            />
            <div className="absolute inset-y-0 left-0 w-64 shadow-xl">
              <Sidebar user={user} collapsed={false} onNavigate={() => setMobileOpen(false)} />
            </div>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Mobile top bar */}
          <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-card px-4 md:hidden">
            <Button variant="ghost" size="icon" onClick={() => setMobileOpen(true)} aria-label="Open menu">
              <MenuIcon />
            </Button>
            <BrandMark />
            <div className="ml-auto flex items-center">
              {FEATURES.assistant && <MobileAssistantButton />}
              <NotificationsBell tone="bar" />
            </div>
          </header>

          {preview && (
            <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 md:px-6">
              <TriangleAlertIcon className="size-3.5 shrink-0" />
              Preview mode: not connected to Supabase yet. Add the dev project keys to .env.local to enable sign-in and saving.
            </div>
          )}

          <main className={cn('flex-1', pathname === '/pipeline' && 'bg-[#F7F7F5]', loanId ? 'px-4 pb-3' : 'px-4 py-4 md:px-5')}>
            <div className={pathname === '/' ? 'mx-auto max-w-[1600px]' : ''}>
              <Outlet />
            </div>
          </main>
        </div>
      </div>
      {!preview && <NewLeadDialog open={newLeadOpen} onOpenChange={setNewLeadOpen} preset={newLeadPreset} />}
      {!preview && <FileTextsHost />}
      {!preview && <GuideViewerHost />}
      {!preview && FEATURES.inbox && <MessageWatchers />}
    </NewLeadContext.Provider>
  )
}
