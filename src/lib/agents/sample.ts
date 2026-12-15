// Agent Studio sample data (Connor, 2026-12-15): Captain, Emily, Quincy and
// James, taken from Bot Studio's demo (Downloads/Grok-Bot-HQ/src/data/seed.ts).
// The bots are not connected yet, so these are pretend tasks, messages and
// content. Times are relative to "now" so the page always looks current.

export type BotId = 'captain' | 'emily' | 'quincy' | 'james'

export interface Bot {
  id: BotId
  name: string
  role: string
  /** The bot's color everywhere: its robot in the office, its dot and its cards. */
  color: string
}

/** Order on the page. Captain leads. */
export const BOTS: Bot[] = [
  { id: 'captain', name: 'Captain', role: 'Chief of staff', color: '#FFAF2C' },
  { id: 'emily', name: 'Emily', role: 'Content', color: '#F079AD' },
  { id: 'quincy', name: 'Quincy', role: 'Brand', color: '#9E82FF' },
  { id: 'james', name: 'James', role: 'Lead connector', color: '#35C7A4' },
]

/**
 * Seat order in the 3D office. Each desk has a fixed robot color (teal, amber,
 * purple, pink in public/agent-office.html), so this order gives every bot its own color.
 */
export const OFFICE_SEATS: BotId[] = ['james', 'captain', 'quincy', 'emily']

export const botById = (id: string): Bot | undefined => BOTS.find((b) => b.id === id)

export type TaskStatus = 'todo' | 'in_progress' | 'needs_approval' | 'done'

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  needs_approval: 'Needs my approval',
  done: 'Done',
}

export interface AgentTask {
  id: string
  title: string
  owner: BotId
  status: TaskStatus
  clientName?: string
  /** The Media item this task made, when it made one. */
  mediaId?: string
  createdAt: string
}

/** "action" needs Connor; "update" is progress; "chatter" is FYI. */
export type MessageKind = 'action' | 'update' | 'chatter'

export interface AgentMessage {
  id: string
  /** A bot, or 'me' for what Connor asked. */
  botId: BotId | 'me'
  text: string
  kind: MessageKind
  at: string
  mediaId?: string
}

/** social = a post; content = flyers, newsletters and other pieces; caption = saved by Connor. */
export type MediaKind = 'social' | 'content' | 'caption'
/** waiting = needs Connor's approval; saved = his own saved caption or picture. */
export type MediaStatus = 'waiting' | 'approved' | 'rejected' | 'saved'

export const MEDIA_KIND_LABEL: Record<MediaKind, string> = { social: 'Social post', content: 'Content', caption: 'Caption' }

export interface MediaItem {
  id: string
  /** Who made it: a bot, or 'me' for Connor's own. */
  botId: BotId | 'me'
  kind: MediaKind
  title: string
  /** Where it would go, e.g. "Instagram · @mps.mortgage". */
  channel?: string
  body: string
  /** A picture saved in this browser (data: address) or an https link. */
  imageUrl?: string
  status: MediaStatus
  createdAt: string
  decidedAt?: string
  rejectReason?: string
  taskId?: string
}

export interface StudioState {
  version: 1
  tasks: AgentTask[]
  messages: AgentMessage[]
  media: MediaItem[]
}

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export function buildSample(now = Date.now()): StudioState {
  const ago = (ms: number) => new Date(now - ms).toISOString()
  const FOOT = 'MPS Mortgage LLC · NMLS #2501110 · Equal Housing Opportunity'

  const media: MediaItem[] = [
    {
      id: 'md1',
      botId: 'emily',
      kind: 'social',
      title: 'Instagram carousel: "5 things to do before you house hunt"',
      channel: 'Instagram · @mps.mortgage',
      body: `Thinking about buying in DFW in 2027? Start here 👇\n\n1. Check your credit (and don't open new cards)\n2. Know your monthly comfort zone, not just your max\n3. Save for closing costs, not just the down payment\n4. Get pre-approved before you tour\n5. Pick a lender who picks up the phone\n\nQuestions? DM us or tap the link in bio.\n\n${FOOT}`,
      status: 'waiting',
      createdAt: ago(7 * HOUR),
      taskId: 't4',
    },
    {
      id: 'md2',
      botId: 'quincy',
      kind: 'content',
      title: 'Brand check: Q1 open-house flyer copy',
      channel: 'Internal · marketing folder',
      body: 'Headline: "Your DFW home loan, handled locally."\nSub: "Purchase, refinance and HELOC options from a Dallas-Fort Worth broker who answers the phone."\n\nChanges from Emily\'s draft: replaced "lowest rates in Texas" (unsupported claim) and added NMLS + Equal Housing logo to the footer.',
      status: 'waiting',
      createdAt: ago(1 * DAY),
      taskId: 't5',
    },
    {
      id: 'md3',
      botId: 'emily',
      kind: 'social',
      title: 'Facebook post: first-time buyer myth',
      channel: 'Facebook · MPS Mortgage',
      body: `Myth: you need 20% down to buy a home.\n\nMany first-time buyers in Texas put down far less. The right amount depends on your goals, your monthly comfort zone and the loan program.\n\nWant to see your options? Send us a message.\n\n${FOOT}`,
      status: 'waiting',
      createdAt: ago(3 * HOUR),
      taskId: 't15',
    },
    {
      id: 'md4',
      botId: 'emily',
      kind: 'social',
      title: 'Facebook post: Closed! Hannah Lee',
      channel: 'Facebook · MPS Mortgage',
      body: 'Congrats to Hannah on her new home in McKinney! 🔑 Thank you to Kim Alvarez for a smooth one.',
      status: 'approved',
      createdAt: ago(10 * DAY),
      decidedAt: ago(10 * DAY),
      taskId: 't13',
    },
    {
      id: 'md5',
      botId: 'emily',
      kind: 'content',
      title: 'Newsletter: December market notes',
      channel: 'Past clients list',
      body: 'Draft that promised "rates will fall in January".',
      status: 'rejected',
      rejectReason: 'No rate predictions. Rewrite around inventory.',
      createdAt: ago(3 * DAY),
      decidedAt: ago(3 * DAY),
    },
    {
      id: 'md6',
      botId: 'me',
      kind: 'caption',
      title: 'Before your first showing',
      body: 'What monthly payment fits your budget? Bring a target and a list of questions to your first conversation.',
      status: 'saved',
      createdAt: ago(5 * DAY),
    },
    {
      id: 'md7',
      botId: 'me',
      kind: 'caption',
      title: 'The four parts of a payment',
      body: 'A short explainer on principal, interest, taxes and insurance.',
      status: 'saved',
      createdAt: ago(6 * DAY),
    },
  ]

  const tasks: AgentTask[] = [
    { id: 't1', title: 'First-touch text to new lead', owner: 'james', status: 'in_progress', clientName: 'Tasha Greene', createdAt: ago(3 * HOUR) },
    { id: 't3', title: 'Build January content calendar', owner: 'emily', status: 'in_progress', createdAt: ago(2 * DAY) },
    { id: 't4', title: 'Instagram carousel: house-hunt checklist', owner: 'emily', status: 'needs_approval', mediaId: 'md1', createdAt: ago(8 * HOUR) },
    { id: 't15', title: 'Facebook post: 20% down myth', owner: 'emily', status: 'needs_approval', mediaId: 'md3', createdAt: ago(4 * HOUR) },
    { id: 't5', title: 'Brand review of open-house flyer', owner: 'quincy', status: 'needs_approval', mediaId: 'md2', createdAt: ago(1 * DAY) },
    { id: 't7', title: 'Track option period (ends Dec 19)', owner: 'captain', status: 'in_progress', clientName: 'Robert Okafor', createdAt: ago(1 * DAY) },
    { id: 't9', title: 'Re-engage quiet DSCR lead', owner: 'james', status: 'todo', clientName: 'Ethan Brooks', createdAt: ago(1 * HOUR) },
    { id: 't10', title: 'Refresh Google Business profile photos', owner: 'quincy', status: 'todo', createdAt: ago(2 * DAY) },
    { id: 't12', title: 'Appraisal status update to buyer agent', owner: 'captain', status: 'todo', clientName: 'Grace Whitfield', createdAt: ago(6 * HOUR) },
    { id: 't13', title: 'Closed post for Hannah Lee', owner: 'emily', status: 'done', clientName: 'Hannah Lee', mediaId: 'md4', createdAt: ago(11 * DAY) },
    { id: 't14', title: 'Logo usage guide v1', owner: 'quincy', status: 'done', createdAt: ago(6 * DAY) },
  ]

  const msg = (id: string, botId: AgentMessage['botId'], text: string, kind: MessageKind, at: number, mediaId?: string): AgentMessage => ({ id, botId, text, kind, at: ago(at), mediaId })
  const messages: AgentMessage[] = [
    msg('m1', 'captain', "Morning plan: 3 pieces of content are waiting on you in Media, and Okafor's option period ends Dec 19.", 'action', 25 * MIN),
    msg('m3', 'emily', 'January content calendar is 60% done. Pulling 3 topics from recent buyer questions.', 'update', 1.2 * HOUR),
    msg('m4', 'james', 'New lead: Tasha Greene, purchase around $285K, from the Instagram ad. Working on the first touch.', 'update', 2 * HOUR),
    msg('m19', 'emily', 'Facebook post ready: the 20% down myth.', 'action', 3 * HOUR, 'md3'),
    msg('m5', 'quincy', 'Swapped the flyer accent color back to MPS navy. Old one failed contrast on print.', 'chatter', 3 * HOUR),
    msg('m8', 'emily', 'Instagram carousel ready: "5 things to do before you house hunt".', 'action', 7 * HOUR, 'md1'),
    msg('m9', 'quincy', 'Reviewed 14 old posts. All have NMLS in caption now.', 'chatter', 9 * HOUR),
    msg('m12', 'quincy', 'Flyer copy needs your sign-off. I removed an unsupported "lowest rates" claim.', 'action', 1 * DAY, 'md2'),
    msg('m14', 'emily', 'Engagement on the Hannah Lee closing post: 212 likes, 9 shares.', 'chatter', 1.5 * DAY),
    msg('m15', 'captain', 'Weekly pipeline: 4 new, 3 pre-qual, 2 pre-approved, 2 under contract, 2 closed.', 'update', 2 * DAY),
    msg('m16', 'james', 'Ethan Brooks (DSCR) has gone quiet 33 days. Want a re-engagement draft?', 'action', 2.2 * DAY),
    msg('m17', 'quincy', 'Logo usage guide v1 is done and in the shared drive.', 'update', 6 * DAY),
  ]

  return { version: 1, tasks, messages, media }
}
