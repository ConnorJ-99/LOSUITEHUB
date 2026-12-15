import { useState } from 'react'
import { Link } from 'react-router'
import { BotIcon, CheckIcon, PencilIcon, PlusIcon, Trash2Icon, Undo2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { confirmAction, CopyButton, Input, SearchInput, TextArea, ToggleChip, ToggleChipGroup } from '@/components/shared'
import { BotBadge } from '@/components/agents/parts'
import { makerColor, makerName, timeAgo } from '@/lib/agents/display'
import { BOTS, MEDIA_KIND_LABEL, type BotId, type MediaItem } from '@/lib/agents/sample'
import { addMedia, approveMedia, editMedia, filterMedia, MEDIA_FILTERS, mediaCount, rejectMedia, removeMedia, type MediaFilter } from '@/lib/agents/studio'
import { updateStudio, useStudio } from '@/lib/agents/useStudio'

const MAX_PICTURE = 1_500_000

/**
 * Media (Connor, 2026-12-15): where the content goes. Posts and pieces the
 * bots make wait here for Approve, Edit or Send back, next to Connor's own
 * saved captions and pictures. Nothing is posted or sent from here.
 */
export function MediaPage() {
  const state = useStudio()
  const [status, setStatus] = useState<MediaFilter>('waiting')
  const [maker, setMaker] = useState<BotId | 'me' | 'all'>('all')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<MediaItem | null>(null)
  const [rejecting, setRejecting] = useState<MediaItem | null>(null)
  const [adding, setAdding] = useState(false)
  const items = filterMedia(state.media, status, maker, search)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <h1 className="text-[22px] leading-tight">Media</h1>
        <p className="pb-0.5 text-sm text-muted-foreground">Posts and content from the team, plus your saved captions and pictures. Approving marks it ready; nothing is posted from here.</p>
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

      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <ToggleChipGroup>
          {MEDIA_FILTERS.map((f) => (
            <ToggleChip key={f.id} label={`${f.label} ${mediaCount(state.media, f.id)}`} pressed={status === f.id} onChange={() => setStatus(f.id)} />
          ))}
        </ToggleChipGroup>
        <span className="hidden h-5 w-px bg-border sm:block" />
        <ToggleChipGroup>
          <ToggleChip label="Everyone" pressed={maker === 'all'} onChange={() => setMaker('all')} />
          {BOTS.map((b) => (
            <ToggleChip key={b.id} label={b.name} pressed={maker === b.id} onChange={() => setMaker(maker === b.id ? 'all' : b.id)} />
          ))}
          <ToggleChip label="Mine" pressed={maker === 'me'} onChange={() => setMaker(maker === 'me' ? 'all' : 'me')} />
        </ToggleChipGroup>
        <SearchInput label="Search media" value={search} onChange={setSearch} placeholder="Search words…" className="ml-auto w-56 [&_label]:sr-only" />
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          {status === 'waiting' ? 'Nothing is waiting on you.' : 'No media here yet.'}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
          {items.map((m) => (
            <MediaCard key={m.id} item={m} onEdit={() => setEditing(m)} onReject={() => setRejecting(m)} />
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

function MediaCard({ item: m, onEdit, onReject }: { item: MediaItem; onEdit: () => void; onReject: () => void }) {
  const [label, pill] = STATUS_PILL[m.status]
  return (
    <article className="flex flex-col rounded-xl border border-l-4 bg-card shadow-soft" style={{ borderLeftColor: makerColor(m.botId) }}>
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <BotBadge id={m.botId} size={22} />
        <p className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
          <span className="font-semibold text-foreground">{makerName(m.botId)}</span> · {MEDIA_KIND_LABEL[m.kind]} · {timeAgo(m.createdAt)}
        </p>
        <span className={`rounded px-1.5 py-px text-[10px] font-semibold ${pill}`}>{label}</span>
      </div>
      <div className="flex-1 px-3 py-2">
        <h2 className="text-sm leading-snug font-semibold">{m.title}</h2>
        {m.channel && <p className="text-[11px] text-muted-foreground">{m.channel}</p>}
        {m.imageUrl && <img src={m.imageUrl} alt={m.title} className="mt-2 max-h-48 w-full rounded-md border object-cover" />}
        <p className="mt-1.5 line-clamp-[8] text-[13px] leading-snug whitespace-pre-line text-foreground/85">{m.body}</p>
        {m.status === 'rejected' && m.rejectReason && <p className="mt-2 rounded-md bg-red-50 px-2 py-1 text-xs text-red-800">Why: {m.rejectReason}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t px-3 py-2">
        {m.status === 'waiting' && (
          <>
            <Button size="xs" onClick={() => updateStudio((s) => approveMedia(s, m.id))}>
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
        <CopyButton text={m.body} size="xs" variant="ghost" what={MEDIA_KIND_LABEL[m.kind]} />
        {m.botId === 'me' && (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Delete"
            title="Delete"
            onClick={async () => {
              if (await confirmAction(`Delete "${m.title}" from Media? This can't be undone.`, { confirmLabel: 'Delete', destructive: true })) updateStudio((s) => removeMedia(s, m.id))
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
  const [title, setTitle] = useState(item.title)
  const [body, setBody] = useState(item.body)
  const [channel, setChannel] = useState(item.channel ?? '')
  const save = (approve: boolean) => {
    updateStudio((s) => (approve ? approveMedia(s, item.id, { title, body }) : editMedia(s, item.id, { title, body, channel: channel.trim() || undefined })))
    onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit {MEDIA_KIND_LABEL[item.kind].toLowerCase()}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input label="Title" value={title} onChange={setTitle} />
          <Input label="Where it goes" value={channel} onChange={setChannel} placeholder="Instagram, Facebook, flyer…" />
          <TextArea label="Words" value={body} onChange={setBody} rows={10} />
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
  const [reason, setReason] = useState('')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send back to {makerName(item.botId)}</DialogTitle>
        </DialogHeader>
        <TextArea label="What should change? (optional)" value={reason} onChange={setReason} rows={4} placeholder="e.g. No rate predictions. Rewrite around inventory." />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              updateStudio((s) => rejectMedia(s, item.id, reason))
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
  const [title, setTitle] = useState('')
  const [channel, setChannel] = useState('')
  const [body, setBody] = useState('')
  const [picture, setPicture] = useState<string | undefined>()
  const [pictureError, setPictureError] = useState('')

  const pick = (file: File | undefined) => {
    setPictureError('')
    if (!file) return setPicture(undefined)
    if (!file.type.startsWith('image/')) return setPictureError('Pick a picture (JPG, PNG, WebP or GIF).')
    if (file.size > MAX_PICTURE) return setPictureError('That picture is over 1.5 MB. Pick a smaller one.')
    const reader = new FileReader()
    reader.onload = () => setPicture(String(reader.result))
    reader.readAsDataURL(file)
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
          <TextArea label="Words" value={body} onChange={setBody} rows={6} />
          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor="media-picture">
              Picture (optional, up to 1.5 MB)
            </label>
            <input id="media-picture" type="file" accept="image/*" onChange={(e) => pick(e.target.files?.[0])} className="block w-full text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-2.5 file:py-1 file:text-sm" />
            {pictureError && <p className="text-xs text-destructive">{pictureError}</p>}
            {picture && <img src={picture} alt="" className="max-h-40 rounded-md border object-cover" />}
            <p className="text-[11px] text-muted-foreground">Saved in this browser only for now, not in the database.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!title.trim()}
            onClick={() => {
              updateStudio((s) => addMedia(s, { title, body, channel, imageUrl: picture }))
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
