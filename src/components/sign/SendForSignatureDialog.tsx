import { useRef, useState } from 'react'
import { PlusIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, Select, TextArea, ToggleChip, confirmAction } from '@/components/shared'
import { downloadDocument, saveGeneratedPdf, useLoanDocuments, useUploadDocument, type DocumentKind } from '@/lib/api/documents'
import { useShareRecipients } from '@/lib/api/estimateShares'
import { useSendToSign } from '@/lib/api/sign'
import type { LoanProfile } from '@/lib/api/types'
import type { Condition } from '@/lib/loanfile/conditions'
import { makeLetter } from '@/lib/sign/letter'
import { looksPrivate } from '../../../supabase/functions/document-upload/info'
import { FIELD_LABEL, FIELD_SIZE, MAX_PAGES, MAX_SIGNERS, emailOk, isMyHomeSigner, normEmail, pdfProblem, signersProblem, type FieldKind, type SignBox } from '../../../supabase/functions/sign/rules'
import { PdfPages } from './PdfPages'
import { SignLinkRow, type NewSignLink } from './SignLinks'

type Person = { key: number; name: string; email: string; contactId: string | null }
type Placed = SignBox & { id: number; signer: number }
type Source = 'letter' | 'upload' | 'file'
const COLORS = ['border-sky-500 bg-sky-200/60', 'border-emerald-500 bg-emerald-200/60', 'border-amber-500 bg-amber-200/60', 'border-fuchsia-500 bg-fuchsia-200/60', 'border-red-500 bg-red-200/60', 'border-indigo-500 bg-indigo-200/60']
let made = 0
const next = () => ++made
const clamp = (n: number, max: number) => Math.min(Math.max(0, n), Math.max(0, max))
const initialsOf = (name: string) => name.trim().split(/\s+/).map((w) => w[0]).join('').toUpperCase()

/**
 * Send for signature (Connor, 2026-11-30): a typed letter or a PDF, who signs
 * (name and email required), where, then a link for each person. The links
 * are copied or saved as drafts; nothing is sent from here.
 */
export function SendForSignatureDialog({ loan, condition = null, onClose }: { loan: LoanProfile; condition?: Condition | null; onClose: () => void }) {
  const people = useShareRecipients(loan.id)
  const docs = useLoanDocuments(loan.id)
  const upload = useUploadDocument(loan.id, loan.organizationId)
  const send = useSendToSign(loan.id)
  const [step, setStep] = useState<'what' | 'where' | 'links'>('what')
  const [source, setSource] = useState<Source>('letter')
  const [title, setTitle] = useState('Letter of explanation')
  const [re, setRe] = useState('')
  const [body, setBody] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [docId, setDocId] = useState<string | null>(null)
  const [signers, setSigners] = useState<Person[]>([])
  const [bytes, setBytes] = useState<Uint8Array | null>(null)
  const [pages, setPages] = useState(0)
  const [boxes, setBoxes] = useState<Placed[]>([])
  const [who, setWho] = useState(0)
  const [tool, setTool] = useState<FieldKind>('signature')
  const [inMyHome, setInMyHome] = useState(false)
  const [busy, setBusy] = useState(false)
  const [links, setLinks] = useState<NewSignLink[]>([])
  // Saved to Documents already (a retry doesn't save it twice).
  const saved = useRef<{ bytes: Uint8Array; id: string } | null>(null)
  // What the boxes were placed on: going back and changing nothing keeps them.
  const placedOn = useRef('')

  const pdfs = (docs.data ?? []).filter((d) => (d.contentType ?? '').includes('pdf') || d.fileName.toLowerCase().endsWith('.pdf'))
  const borrowers = people.data ?? []
  const edit = (key: number, patch: Partial<Person>) => setSigners((s) => s.map((p) => (p.key === key ? { ...p, ...patch } : p)))
  const pickSource = (s: Source) => {
    setSource(s)
    if (s !== 'letter' && title === 'Letter of explanation') setTitle('')
    if (s === 'letter' && !title.trim()) setTitle('Letter of explanation')
  }
  const canMyHome = signers.filter((p) => borrowers.some((b) => b.contactId === p.contactId && isMyHomeSigner(b, p)))
  const problem =
    !title.trim() ? 'Give the document a name.'
    : source === 'letter' && !body.trim() ? 'Type the letter.'
    : source === 'letter' && looksPrivate(`${re} ${body}`) ? 'Leave out Social Security numbers and full account numbers (the last 4 digits are fine).'
    : source === 'upload' && !file ? 'Choose a PDF.'
    : source === 'file' && !docId ? 'Pick a document.'
    : !signers.length ? 'Add at least one signer.'
    : signers.some((p) => p.name.trim().length < 2) ? "Type each signer's name."
    : signers.some((p) => !emailOk(normEmail(p.email))) ? "Type each signer's email."
    : null

  const toPlace = async () => {
    setBusy(true)
    try {
      const key = JSON.stringify([source, docId, file?.name, file?.size, file?.lastModified, source === 'letter' ? [title, re, body, signers.map((p) => p.name)] : 0, signers.map((p) => p.key)])
      if (key !== placedOn.current || !bytes) {
        let b: Uint8Array
        let auto: Placed[] = []
        if (source === 'letter') {
          const l = await makeLetter({ date: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }), title: title.trim(), re, body, signers: signers.map((p) => p.name.trim()) })
          b = l.bytes
          auto = l.boxes.flatMap((list, i) => list.map((f) => ({ ...f, id: next(), signer: signers[i].key })))
        } else {
          const blob = source === 'upload' ? file! : await downloadDocument(pdfs.find((d) => d.id === docId)!)
          b = new Uint8Array(await blob.arrayBuffer())
          const bad = pdfProblem(b)
          if (bad) throw new Error(bad)
        }
        setBytes(b)
        setPages(0)
        setBoxes(auto)
        placedOn.current = key
      }
      setWho(signers[0].key)
      setStep('where')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const place = (page: number, x: number, y: number) => {
    const size = FIELD_SIZE[tool]
    setBoxes((b) => [...b, { id: next(), signer: who, kind: tool, page, ...size, x: clamp(x - size.w / 2, 1 - size.w), y: clamp(y - size.h / 2, 1 - size.h) }])
  }
  const list = signers.map((p) => ({ name: p.name.trim(), email: normEmail(p.email), contactId: p.contactId, fields: boxes.filter((b) => b.signer === p.key).map(({ kind, page, x, y, w, h }) => ({ kind, page, x, y, w, h })) }))
  const cannot = pages > MAX_PAGES ? `This PDF has ${pages} pages. The most is ${MAX_PAGES}.` : pages ? signersProblem(list, pages) : 'Opening the document…'

  const make = async () => {
    if (!(await confirmAction(`Make ${signers.length === 1 ? 'the signing link' : `${signers.length} signing links`} for "${title.trim()}"? The document and its boxes can't be changed after this. Nothing is sent.`, { confirmLabel: 'Make links' }))) return
    setBusy(true)
    try {
      let id = source === 'file' ? docId : saved.current && saved.current.bytes === bytes ? saved.current.id : null
      if (!id) {
        if (source === 'letter') id = await saveGeneratedPdf(loan.id, loan.organizationId, { file: new Blob([bytes as BlobPart], { type: 'application/pdf' }), fileName: `${title.trim().slice(0, 80)} (to sign).pdf`, kind: 'explanation_letter', propertyId: null, templateVersion: 'letter v1' })
        else id = await upload.mutateAsync({ file: file!, kind: 'other' as DocumentKind, contactId: null })
        if (!id) throw new Error('The document could not be saved. Try again.')
        saved.current = { bytes: bytes!, id }
      }
      const r = await send.mutateAsync({ documentId: id, conditionId: condition?.id ?? null, title: title.trim(), kind: source === 'letter' ? 'letter' : 'upload', signers: list, showInMyhome: inMyHome && canMyHome.length > 0 })
      setLinks(r.links.map((l, i) => ({ name: list[i].name, email: list[i].email, contactId: list[i].contactId, token: l.token })))
      setStep('links')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const close = async () => {
    if (busy) return
    if (step === 'links' && !(await confirmAction('Close? These links are shown only once. If one gets lost, use "New link" under Signatures.', { confirmLabel: 'Close' }))) return
    if (step === 'where' && !(await confirmAction('Close without making the links?', { confirmLabel: 'Close' }))) return
    onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && void close()}>
      <DialogContent className={cn('max-h-[94svh] overflow-y-auto', step === 'where' ? 'sm:max-w-4xl' : 'sm:max-w-2xl')}>
        <DialogHeader>
          <DialogTitle>{step === 'links' ? 'Signing links' : 'Send for signature'}</DialogTitle>
          <DialogDescription>
            {step === 'what' && 'Not for lender disclosures, notes, closing documents, or anything that needs a notary. Some lenders only take certain e-signatures, so check if unsure.'}
            {step === 'where' && 'Pick a person and a box, then click the page. Drag a box to move it, its corner to resize it.'}
            {step === 'links' && `Each link is for one person, works for 14 days and is shown only here. Nothing has been sent.`}
          </DialogDescription>
        </DialogHeader>

        {step === 'what' && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              <ToggleChip label="Type a letter" pressed={source === 'letter'} onChange={() => pickSource('letter')} />
              <ToggleChip label="Upload a PDF" pressed={source === 'upload'} onChange={() => pickSource('upload')} />
              {pdfs.length > 0 && <ToggleChip label="A PDF on this file" pressed={source === 'file'} onChange={() => pickSource('file')} />}
            </div>
            {condition && <p className="text-xs text-muted-foreground">For the condition: {condition.body}</p>}
            {source === 'upload' && <input type="file" accept="application/pdf" aria-label="PDF to sign" className="block w-full text-sm" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !title.trim()) setTitle(f.name.replace(/\.pdf$/i, '').slice(0, 150)) }} />}
            {source === 'file' && <Select label="Document" value={docId} onChange={(v) => { setDocId(v); if (!title.trim()) setTitle((pdfs.find((d) => d.id === v)?.fileName ?? '').replace(/\.pdf$/i, '').slice(0, 150)) }} options={pdfs.map((d) => ({ value: d.id, label: d.fileName }))} placeholder="Pick one" />}
            <Input label={source === 'letter' ? 'Title of the letter' : 'What the signer sees it called'} value={title} onChange={(v) => setTitle(v.slice(0, 150))} />
            {source === 'letter' && (
              <>
                <Input label="RE (optional)" value={re} onChange={(v) => setRe(v.slice(0, 200))} placeholder="e.g. Large deposit on 9/14" />
                <TextArea label="The letter" value={body} onChange={(v) => setBody(v.slice(0, 12000))} rows={8} placeholder="Type it in their words. The date and signature lines are added for you." />
              </>
            )}
            <div>
              <p className="text-sm font-medium">Who signs</p>
              <ul className="mt-1.5 space-y-2">
                {signers.map((p, i) => (
                  <li key={p.key} className="grid grid-cols-[1fr_auto] items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                    <Input label={`Signer ${i + 1} name`} value={p.name} onChange={(name) => edit(p.key, { name })} />
                    <Input label={`Signer ${i + 1} email`} type="email" value={p.email} onChange={(email) => edit(p.key, { email })} className="max-sm:order-3" />
                    <Button size="icon-sm" variant="ghost" aria-label={`Remove signer ${i + 1}`} onClick={() => setSigners((s) => s.filter((x) => x.key !== p.key))}>
                      <XIcon />
                    </Button>
                  </li>
                ))}
              </ul>
              {signers.length < MAX_SIGNERS && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {borrowers.filter((b) => !signers.some((s) => s.contactId === b.contactId)).map((b) => (
                    <Button key={b.contactId} size="xs" variant="outline" onClick={() => setSigners((s) => [...s, { key: next(), name: b.name, email: b.email ?? '', contactId: b.contactId }])}>
                      <PlusIcon />
                      {b.name}
                    </Button>
                  ))}
                  <Button size="xs" variant="outline" onClick={() => setSigners((s) => [...s, { key: next(), name: '', email: '', contactId: null }])}>
                    <PlusIcon />
                    Someone else
                  </Button>
                </div>
              )}
            </div>
            {signers.some((p) => p.contactId) && (
              <div className="space-y-1">
                <ToggleChip label="Also show in MyHome" pressed={inMyHome && canMyHome.length > 0} disabled={!canMyHome.length} onChange={setInMyHome} />
                <p className="text-xs text-muted-foreground">
                  {canMyHome.length
                    ? `${canMyHome.map((p) => p.name.trim()).join(' and ')} can sign it there once signed in to MyHome. ${canMyHome.length < signers.length ? 'Everyone else signs through their link.' : 'Their link works too.'}`
                    : "MyHome needs a borrower whose name and email here match the file."}
                </p>
              </div>
            )}
          </div>
        )}

        {step === 'where' && bytes && (
          <div className="space-y-3">
            <div className="sticky -top-6 z-20 space-y-2 border-b bg-background py-2">
              <div className="flex flex-wrap gap-1.5">
                {signers.map((p, i) => (
                  <button key={p.key} type="button" aria-pressed={who === p.key} onClick={() => setWho(p.key)} className={cn('rounded-full border-2 px-3 py-1 text-xs font-medium', COLORS[i], who === p.key ? 'ring-2 ring-foreground/60' : 'opacity-60')}>
                    {p.name}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(FIELD_LABEL) as FieldKind[]).map((k) => (
                  <ToggleChip key={k} label={FIELD_LABEL[k]} pressed={tool === k} onChange={() => setTool(k)} />
                ))}
              </div>
            </div>
            <PdfPages
              bytes={bytes}
              onLoaded={setPages}
              onPageClick={place}
              overlay={(n) =>
                boxes
                  .filter((b) => b.page === n)
                  .map((b) => {
                    const i = signers.findIndex((p) => p.key === b.signer)
                    return <Box key={b.id} box={b} color={COLORS[i] ?? COLORS[0]} label={b.kind === 'initials' ? `${initialsOf(signers[i]?.name ?? '')} initials` : `${signers[i]?.name.split(' ')[0] ?? ''}: ${FIELD_LABEL[b.kind]}`} onChange={(patch) => setBoxes((s) => s.map((x) => (x.id === b.id ? { ...x, ...patch } : x)))} onRemove={() => setBoxes((s) => s.filter((x) => x.id !== b.id))} />
                  })
              }
            />
          </div>
        )}

        {step === 'links' && (
          <ul className="space-y-2">
            {links.map((l) => (
              <SignLinkRow key={l.token} loan={loan} title={title.trim()} link={l} people={borrowers} />
            ))}
          </ul>
        )}

        <DialogFooter className={cn('items-center', step === 'where' && 'sticky -bottom-6 z-20 border-t bg-background py-2')}>
          {step === 'what' && problem && (signers.length > 0 || body || file || docId) && <p className="mr-auto text-xs text-destructive">{problem}</p>}
          {step === 'where' && cannot && <p className="mr-auto text-xs text-destructive">{cannot}</p>}
          {step === 'what' && (
            <>
              <Button variant="outline" onClick={() => void close()}>
                Cancel
              </Button>
              <Button disabled={!!problem || busy} onClick={() => void toPlace()}>
                {busy ? 'Opening…' : 'Next: where to sign'}
              </Button>
            </>
          )}
          {step === 'where' && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setStep('what')}>
                Back
              </Button>
              <Button disabled={!!cannot || busy} onClick={() => void make()}>
                {busy ? 'Making…' : signers.length === 1 ? 'Make the link' : 'Make the links'}
              </Button>
            </>
          )}
          {step === 'links' && <Button onClick={() => void close()}>Done</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** One box on the page: drag to move, its corner to resize, arrow keys to nudge, Delete to remove. */
function Box({ box, color, label, onChange, onRemove }: { box: Placed; color: string; label: string; onChange: (patch: Partial<SignBox>) => void; onRemove: () => void }) {
  const start = useRef<{ x: number; y: number; box: Placed; w: number; h: number; size: boolean } | null>(null)
  const down = (e: React.PointerEvent, size: boolean) => {
    e.stopPropagation()
    const page = (e.currentTarget as HTMLElement).closest('[data-page]')!.getBoundingClientRect()
    start.current = { x: e.clientX, y: e.clientY, box, w: page.width, h: page.height, size }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    const s = start.current
    if (!s) return
    const [dx, dy] = [(e.clientX - s.x) / s.w, (e.clientY - s.y) / s.h]
    if (s.size) onChange({ w: Math.min(Math.max(0.03, s.box.w + dx), 1 - s.box.x), h: Math.min(Math.max(0.012, s.box.h + dy), 1 - s.box.y) })
    else onChange({ x: clamp(s.box.x + dx, 1 - s.box.w), y: clamp(s.box.y + dy, 1 - s.box.h) })
  }
  const end = () => (start.current = null)
  const key = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (by) {
      e.preventDefault()
      onChange({ x: clamp(box.x + by[0] * 0.005, 1 - box.w), y: clamp(box.y + by[1] * 0.004, 1 - box.h) })
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      onRemove()
    }
  }
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${label}. Arrow keys move it, Delete removes it.`}
      className={cn('absolute touch-none cursor-move border-2 text-[0.65rem] leading-none font-medium text-black select-none', color)}
      style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
      onPointerDown={(e) => down(e, false)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={key}
    >
      <span className="block truncate p-0.5">{label}</span>
      <button type="button" tabIndex={-1} aria-label={`Remove ${label}`} className="absolute -top-2.5 -right-2.5 grid size-5 place-items-center rounded-full bg-foreground text-background" onPointerDown={(e) => e.stopPropagation()} onClick={onRemove}>
        <XIcon className="size-3" />
      </button>
      <span className="absolute -right-1 -bottom-1 size-3 cursor-nwse-resize touch-none rounded-sm border bg-white" onPointerDown={(e) => down(e, true)} onPointerMove={(e) => (e.stopPropagation(), move(e))} onPointerUp={end} onPointerCancel={end} />
    </div>
  )
}
