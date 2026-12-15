import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { BotIcon, CheckIcon, PencilIcon, PlusIcon, Trash2Icon, Undo2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { confirmAction, CopyButton, Input, SearchInput, TextArea, ToggleChip, ToggleChipGroup } from '@/components/shared'
import { AgentBadge, AssetView } from '@/components/agents/parts'
import { timeAgo } from '@/lib/agents/display'
import { agentColor, MEDIA_KIND_LABEL, type GrokAgent, type MediaAsset, type MediaItem } from '@/lib/agents/model'
import { addMedia, approveMedia, editMedia, filterMedia, linkAsset, MEDIA_FILTERS, mediaCount, rejectMedia, removeMedia, type MediaFilter, type TypeFilter } from '@/lib/agents/studio'
import { useStudio } from '@/lib/agents/useStudio'
import { useGrokAgents, useGrokConnection } from '@/lib/api/agents'

const MAX_PICTURE = 1_500_000
const NO_AGENTS: GrokAgent[] = []
const TYPES: { id: TypeFilter; label: string }[] = [
  { id: 'all', label: 'Any type' },
  { id: 'image', label: 'Pictures' },
  { id: 'video', label: 'Videos' },
  { id: 'text', label: 'Words only' },
]

/**
 * Media (Connor, 2026-12-15): where the content goes. Words, pictures and
 * videos the loan officer's Grok agents make wait here for Approve, Edit or
 * Send back, next to their own saved captions, pictures and links. Nothing is
 * posted or sent from here.
 */
export function MediaPage() {
  const { state } = useStudio()
  const connection = useGrokConnection()
  const agents = useGrokAgents(!!connection.data?.connected).data ?? NO_AGENTS
  const [status, setStatus] = useState<MediaFilter>('waiting')
  const [maker, setMaker] = useState('all')
  const [type, setType] = useState<TypeFilter>('all')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<MediaItem | null>(null)
  const [rejecting, setRejecting] = useState<MediaItem | null>(null)
  const [adding, setAdding] = useState(false)
  const items = filterMedia(state.media, status, maker, search, type)
  // Who has made something: the agents in Media (even ones no longer in Grok), then "Mine".
  const makers = useMemo(() => {
    const seen = new Map<string, string>()
    for (const m of state.media) if (m.by !== 'me' && !seen.has(m.by)) seen.set(m.by, m.byName)
    return [...seen].map(([id, name]) => ({ id, name }))
  }, [state.media])

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <h1 className="text-[22px] leading-tight">Media</h1>
        <p className="pb-0.5 text-sm text-muted-foreground">Words, pictures and videos from your agents, plus your own. Approving marks it ready; nothing is posted from here.</p>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link to="/agent-studio">
              <BotIcon />
              Agent Studio
            </Link>
          </Button>
          <Button size="sm" onClick={() => setAdding(true)}>
            <PlusIcon />
            Add media
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ToggleChipGroup>
          {MEDIA_FILTERS.map((f) => (
            <ToggleChip key={f.id} label={`${f.label} ${mediaCount(state.media, f.id)}`} pressed={status === f.id} onChange={() => setStatus(f.id)} />
          ))}
        </ToggleChipGroup>
        <span className="hidden h-5 w-px bg-border sm:block" />
        <ToggleChipGroup>
          {TYPES.map((t) => (
            <ToggleChip key={t.id} label={t.label} pressed={type === t.id} onChange={() => setType(t.id)} />
          ))}
        </ToggleChipGroup>
        <span className="hidden h-5 w-px bg-border sm:block" />
        <ToggleChipGroup>
          <ToggleChip label="Everyone" pressed={maker === 'all'} onChange={() => setMaker('all')} />
          {makers.map((b) => (
            <ToggleChip key={b.id} label={b.name} pressed={maker === b.id} onChange={() => setMaker(maker === b.id ? 'all' : b.id)} />
          ))}
          <ToggleChip label="Mine" pressed={maker === 'me'} onChange={() => setMaker(maker === 'me' ? 'all' : 'me')} />
        </ToggleChipGroup>
        <SearchInput label="Search media" value={search} onChange={setSearch} placeholder="Search words…" className="ml-auto w-56 [&_label]:sr-only" />
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          {state.media.length === 0 ? 'Nothing here yet. What your agents make shows up here, and you can add your own.' : status === 'waiting' ? 'Nothing is waiting on you.' : 'Nothing matches.'}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
          {items.map((m) => (
            <MediaCard key={m.id} item={m} color={agentColor(agents, m.by)} onEdit={() => setEditing(m)} onReject={() => setRejecting(m)} />
          ))}
        </div>
      )}

      {editing && <EditDialog item={editing} onClose={() => setEditing(null)} />}
      {rejecting && <RejectDialog item={rejecting} onClose={() => setRejecting(null)} />}
      {adding && <AddDialog onClose={() => setAdding(false)} />}
    </div>
  )
}

const STATUS_PILL: Record<MediaItem['status'], [string, string]> = {
  waiting: ['Waiting on you', 'bg-amber-100 text-amber-800'],
  approved: ['Approved', 'bg-emerald-100 text-emerald-800'],
  rejected: ['Sent back', 'bg-red-100 text-red-800'],
  saved: ['Saved', 'bg-slate-100 text-slate-700'],
}

function MediaCard({ item: m, color, onEdit, onReject }: { item: MediaItem; color: string; onEdit: () => void; onReject: () => void }) {
  const { update } = useStudio()
  const [label, pill] = STATUS_PILL[m.status]
  const what = m.asset ? (m.asset.type === 'video' ? 'Video' : 'Picture') : MEDIA_KIND_LABEL[m.kind]
  return (
    <article className="flex flex-col rounded-xl border border-l-4 bg-card shadow-soft" style={{ borderLeftColor: color }}>
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <AgentBadge name={m.byName} color={color} size={22} />
        <p className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
          <span className="font-semibold text-foreground">{m.byName}</span> · {what} · {timeAgo(m.createdAt)}
        </p>
        <span className={`rounded px-1.5 py-px text-[10px] font-semibold ${pill}`}>{label}</span>
      </div>
      <div className="flex-1 px-3 py-2">
        <h2 className="text-sm leading-snug font-semibold">{m.title}</h2>
        {m.channel && <p className="text-[11px] text-muted-foreground">{m.channel}</p>}
        {m.asset && <AssetView asset={m.asset} title={m.title} className="mt-2 max-h-64" />}
        {m.body && <p className="mt-1.5 line-clamp-[8] text-[13px] leading-snug whitespace-pre-line text-foreground/85">{m.body}</p>}
        {m.status === 'rejected' && m.rejectReason && <p className="mt-2 rounded-md bg-red-50 px-2 py-1 text-xs text-red-800">Why: {m.rejectReason}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t px-3 py-2">
        {m.status === 'waiting' && (
          <>
            <Button size="xs" onClick={() => update((s) => approveMedia(s, m.id))}>
              <CheckIcon /> Approve
            </Button>
            <Button size="xs" variant="outline" onClick={onEdit}>
              <PencilIcon /> Edit
            </Button>
            <Button size="xs" variant="ghost" onClick={onReject}>
              <Undo2Icon /> Send back
            </Button>
          </>
        )}
        {m.status !== 'waiting' && (
          <Button size="xs" variant="outline" onClick={onEdit}>
            <PencilIcon /> Edit
          </Button>
        )}
        <span className="ml-auto" />
        {m.body && <CopyButton text={m.body} size="xs" variant="ghost" what="Words" />}
        {m.by === 'me' && (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Delete"
            title="Delete"
            onClick={async () => {
              if (await confirmAction(`Delete "${m.title}" from Media? This can't be undone.`, { confirmLabel: 'Delete', destructive: true })) update((s) => removeMedia(s, m.id))
            }}
          >
            <Trash2Icon />
          </Button>
        )}
      </div>
    </article>
  )
}

function EditDialog({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  const { update } = useStudio()
  const [title, setTitle] = useState(item.title)
  const [body, setBody] = useState(item.body)
  const [channel, setChannel] = useState(item.channel ?? '')
  const save = (approve: boolean) => {
    const edits = { title, body, channel: channel.trim() || undefined }
    update((s) => (approve ? approveMedia(s, item.id, edits) : editMedia(s, item.id, edits)))
    onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {item.asset && <AssetView asset={item.asset} title={item.title} className="max-h-56" />}
          <Input label="Title" value={title} onChange={setTitle} />
          <Input label="Where it goes" value={channel} onChange={setChannel} placeholder="Instagram, Facebook, flyer…" />
          <TextArea label="Words" value={body} onChange={setBody} rows={8} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={item.status === 'waiting' ? 'outline' : 'default'} onClick={() => save(false)} disabled={!title.trim()}>
            Save
          </Button>
          {item.status === 'waiting' && (
            <Button onClick={() => save(true)} disabled={!title.trim()}>
              Save and approve
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RejectDialog({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  const { update } = useStudio()
  const [reason, setReason] = useState('')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send back to {item.byName}</DialogTitle>
        </DialogHeader>
        <TextArea label="What should change? (optional)" value={reason} onChange={setReason} rows={4} placeholder="e.g. Shorter, and add the NMLS line." />
        <p className="text-[11px] text-muted-foreground">This marks it sent back and puts the task in To do. To have the agent redo it, give them the task again in Agent Studio.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              update((s) => rejectMedia(s, item.id, reason))
              onClose()
            }}
          >
            Send back
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AddDialog({ onClose }: { onClose: () => void }) {
  const { update } = useStudio()
  const [title, setTitle] = useState('')
  const [channel, setChannel] = useState('')
  const [body, setBody] = useState('')
  const [asset, setAsset] = useState<MediaAsset | undefined>()
  const [link, setLink] = useState('')
  const [problem, setProblem] = useState('')

  const pick = (file: File | undefined) => {
    setProblem('')
    setLink('')
    if (!file) return setAsset(undefined)
    if (file.type.startsWith('video/')) return setProblem('Videos are too big to keep in the browser. Paste a link to the video instead.')
    if (!file.type.startsWith('image/')) return setProblem('Pick a picture (JPG, PNG, WebP or GIF).')
    if (file.size > MAX_PICTURE) return setProblem('That picture is over 1.5 MB. Pick a smaller one.')
    const reader = new FileReader()
    reader.onload = () => setAsset({ type: 'image', source: 'upload', url: String(reader.result) })
    reader.readAsDataURL(file)
  }
  const paste = (v: string) => {
    setLink(v)
    setProblem('')
    if (!v.trim()) return setAsset(undefined)
    const a = linkAsset(v)
    if (!a) return setProblem('Use a full https:// link.')
    setAsset(a)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add media</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input label="Title" value={title} onChange={setTitle} required />
          <Input label="Where it goes" value={channel} onChange={setChannel} placeholder="Instagram, Facebook, flyer…" />
          <TextArea label="Words" value={body} onChange={setBody} rows={4} />
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="media-picture">
              Picture (up to 1.5 MB)
            </label>
            <input id="media-picture" type="file" accept="image/*,video/*" onChange={(e) => pick(e.target.files?.[0])} className="block w-full text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-2.5 file:py-1 file:text-sm" />
            <Input label="Or a link to a picture or video" value={link} onChange={paste} placeholder="https://…/reel.mp4" />
            {problem && <p className="text-xs text-destructive">{problem}</p>}
            {asset && <AssetView asset={asset} title={title || 'Preview'} className="max-h-48" />}
            <p className="text-[11px] text-muted-foreground">Kept in this browser for now, not in the database.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!title.trim() || !!problem}
            onClick={() => {
              update((s) => addMedia(s, { title, body, channel, asset }))
              onClose()
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
