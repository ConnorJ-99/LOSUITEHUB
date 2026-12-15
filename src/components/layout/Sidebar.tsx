import type * as React from 'react'
import { NavLink } from 'react-router'
import { ChevronsLeftIcon, ChevronsRightIcon, LogOutIcon, PlusIcon } from 'lucide-react'
import { cn } from 'cn'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useNewLead } from '@/components/leads/new-lead-context'
import { useUnreadCount } from '@/lib/api/messages'
import { roleLabels, useAuth, type CurrentUser } from '@/lib/auth/context'
import { NotificationsBell } from '@/components/notifications/NotificationsBell'
import { BrandMark } from './BrandMark'
import { navSections } from './nav'

function initials(name: string): string {
  const parts = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  return (parts[0]?.[0] ?? '?').toUpperCase() + (parts[1]?.[0] ?? '').toUpperCase()
}

/** Shows a tooltip with the label only when the sidebar is collapsed. */
function MaybeTooltip({ label, show, children }: { label: string; show: boolean; children: React.ReactElement }) {
  if (!show) return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

export interface SidebarProps {
  user: CurrentUser
  collapsed: boolean
  onToggleCollapsed?: () => void
  /** Called after navigating, so the mobile drawer can close itself. */
  onNavigate?: () => void
}

export function Sidebar({ user, collapsed, onToggleCollapsed, onNavigate }: SidebarProps) {
  const { signOut } = useAuth()
  const { openNewLead } = useNewLead()
  const unread = useUnreadCount()

  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-2xl bg-sidebar text-sidebar-foreground shadow-card ring-1 ring-sidebar-border">
      <div className={cn('flex h-14 items-center border-b border-sidebar-border px-3', collapsed ? 'justify-center' : 'justify-between')}>
        <BrandMark collapsed={collapsed} />
        {onToggleCollapsed && !collapsed && (
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:bg-muted hover:text-foreground" onClick={onToggleCollapsed} aria-label="Collapse sidebar">
            <ChevronsLeftIcon />
          </Button>
        )}
      </div>

      {!collapsed && (
        <div className="mx-3 mt-3 rounded-xl bg-gradient-to-br from-accent to-white px-3 py-2.5 ring-1 ring-sidebar-border">
          <p className="text-[11px] font-medium text-muted-foreground">{new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</p>
          <p className="mt-0.5 text-[15px] leading-snug font-semibold text-foreground">Welcome back, {user.fullName.split(/\s+/)[0]}!</p>
        </div>
      )}

      <div className="p-3">
        <MaybeTooltip label="New Lead" show={collapsed}>
          <Button
            className={cn('w-full rounded-full bg-navy font-semibold text-white hover:bg-navy/90', collapsed && 'px-0')}
            onClick={() => {
              onNavigate?.()
              openNewLead()
            }}
            aria-label="New Lead"
          >
            <PlusIcon />
            {!collapsed && 'New Lead'}
          </Button>
        </MaybeTooltip>
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-3 ">
        {navSections.filter((s) => !s.adminOnly || user.role === 'owner' || user.role === 'admin').map((section, i) => (
          <div key={section.label ?? i} className="space-y-0.5">
            {section.label && !collapsed && (
              <p className="px-2 pb-1 text-[11px] font-semibold tracking-[0.12em] text-muted-foreground/70 uppercase">
                {section.label}
              </p>
            )}
            {section.items.map((item) => (
              <MaybeTooltip key={item.to} label={item.label} show={collapsed}>
                <NavLink
                  to={item.to}
                  end={item.to === '/'}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'flex h-9 items-center gap-2.5 rounded-xl px-3 text-[13.5px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                      collapsed && 'justify-center',
                      isActive
                        ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground shadow-[0_6px_14px_-6px_rgb(79_110_247/0.6)]'
                        : 'text-sidebar-foreground hover:bg-accent hover:text-accent-foreground',
                    )
                  }
                >
                  <span className="relative">
                    <item.icon className="size-4 shrink-0" />
                    {item.unreadBadge && collapsed && !!unread.data && <span className="absolute -top-1 -right-1 size-2 rounded-full bg-primary" aria-label={`${unread.data} unread`} />}
                  </span>
                  {!collapsed && item.label}
                  {item.soon && !collapsed && <span className="ml-auto rounded-full bg-muted px-1.5 py-px text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">Soon</span>}
                  {item.unreadBadge && !collapsed && !!unread.data && (
                    <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[0.7rem] font-semibold text-primary-foreground tabular-nums" aria-label={`${unread.data} unread`}>
                      {unread.data}
                    </span>
                  )}
                </NavLink>
              </MaybeTooltip>
            ))}
          </div>
        ))}
      </nav>

      {onToggleCollapsed && collapsed && (
        <div className="flex justify-center pb-2">
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:bg-muted hover:text-foreground" onClick={onToggleCollapsed} aria-label="Expand sidebar">
            <ChevronsRightIcon />
          </Button>
        </div>
      )}

      <div className={cn('flex gap-1 border-t border-sidebar-border p-3', collapsed ? 'flex-col items-center' : 'items-center')}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(
                'flex w-full min-w-0 items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-muted',
                collapsed && 'justify-center',
              )}
            >
              <Avatar className="size-8">
                <AvatarFallback className="bg-accent text-xs font-semibold text-accent-foreground">
                  {initials(user.fullName)}
                </AvatarFallback>
              </Avatar>
              {!collapsed && (
                <div className="min-w-0 leading-tight">
                  <p className="truncate text-sm font-semibold text-foreground">{user.fullName}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {user.role ? roleLabels[user.role] : 'No organization yet'}
                  </p>
                </div>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-56">
            <DropdownMenuLabel className="font-normal">
              <p className="text-sm font-medium">{user.fullName}</p>
              <p className="text-xs text-muted-foreground">{user.email}</p>
              {user.organizationName && <p className="text-xs text-muted-foreground">{user.organizationName}</p>}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => signOut()}>
              <LogOutIcon />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <NotificationsBell tone="sidebar" />
      </div>
    </aside>
  )
}
