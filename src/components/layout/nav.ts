import {
  BotIcon,
  ChartColumnIcon,
  CalculatorIcon,
  ExternalLinkIcon,
  FileTextIcon,
  HandshakeIcon,
  KanbanIcon,
  LandmarkIcon,
  InboxIcon,
  MessagesSquareIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react'
import { FEATURES } from '@/lib/features'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  /** Shows the count of unread texts and emails next to the label. */
  unreadBadge?: boolean
  /** Shows "Soon": the page says it's coming soon. */
  soon?: boolean
}

export interface NavSection {
  label?: string
  /** Shown only to owners and admins (Connor, 2026-11-13). */
  adminOnly?: boolean
  items: NavItem[]
}

// Loan file management (Connor, 2026-12-13): the Pipeline is home; hidden pages come back with their switch.
export const navSections: NavSection[] = [
  {
    items: [
      ...(FEATURES.today ? [{ to: '/', label: 'Today', icon: InboxIcon }] : []),
      ...(FEATURES.inbox ? [{ to: '/inbox', label: 'Inbox', icon: MessagesSquareIcon, unreadBadge: true }] : []),
      ...(FEATURES.assistant ? [{ to: '/assistant', label: 'Assistant', icon: SparklesIcon }] : []),
      { to: '/pipeline', label: 'Pipeline', icon: KanbanIcon },
      ...(FEATURES.contactsList ? [{ to: '/contacts', label: 'Contacts', icon: UsersIcon }] : []),
      ...(FEATURES.partnerCenter ? [{ to: '/partners', label: 'Partner center', icon: HandshakeIcon }] : []),
      ...(FEATURES.pages ? [{ to: '/pages', label: 'Pages', icon: FileTextIcon }] : []),
      { to: '/estimates', label: 'Estimates', icon: CalculatorIcon },
      { to: '/closed-loans', label: 'Closed loans', icon: LandmarkIcon },
      { to: '/reports', label: 'Reports', icon: ChartColumnIcon },
      { to: '/product-search', label: 'Product Search', icon: SearchIcon },
      // Agent Studio (Connor, 2026-12-15): shown as "Soon" until agentStudio is on. Media is off the sidebar (Connor, 2026-12-15: "we can remove the media aspect"); /media still opens if typed.
      { to: '/agent-studio', label: 'Agent Studio', icon: BotIcon, soon: !FEATURES.agentStudio },
      ...(FEATURES.quickLinks ? [{ to: '/quick-links', label: 'Quick Links', icon: ExternalLinkIcon }] : []),
    ],
  },
  {
    // Lenders opens from Settings. Dev pages are off the sidebar (2026-12-10); /dev/components and /dev/loan-file still open if typed.
    items: [{ to: '/settings', label: 'Settings', icon: SettingsIcon }],
  },
]
