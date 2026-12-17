import { useEffect, useRef, useState } from 'react'
import { useAiFillAnim } from '@/lib/aifill/animStore'
import { cn } from 'cn'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import {
  CalculatorIcon,
  ClipboardListIcon,
  RotateCcwIcon,
  ChevronDownIcon,
  FileTextIcon,
  FileUpIcon,
  FolderIcon,
  HomeIcon,
  LayersIcon,
  MailIcon,
  MessagesSquareIcon,
  NotebookPenIcon,
  PauseCircleIcon,
  PencilIcon,
  SearchXIcon,
  SmartphoneIcon,
  SparklesIcon,
  StarIcon,
  Trash2Icon,
  TriangleAlertIcon,
  WorkflowIcon,
  SendIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { useSendLeadToZuop } from '@/lib/api/zuop'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Card, EmptyState, confirmAction } from '@/components/shared'
import { ClosedLoanCard } from '@/components/closed/ClosedLoanCard'
import { LoansTab } from '@/components/closed/LoansTab'
import { MyHomeTab } from '@/components/myhome/MyHomeTab'
import { ConditionsTab } from '@/components/conditions/ConditionsTab'
import { DocumentsTab } from '@/components/documents/DocumentsTab'
import { RequestDocumentsHost, openRequestDocuments } from '@/components/documents/RequestDocumentsHost'
import { EditLeadDialog } from '@/components/leads/EditLeadDialog'
import { ChevronProgress, CompactHeader, FileNav, OverflowMenu, TeamChip, type FileNavItem, type KeyFigure, type TeamMember } from '@/components/loanfile'
import { useSelectedCashToClose } from '@/lib/api/headerFigures'
import { LoanNumberChips } from '@/components/loanfile/LoanNumberChips'
import { NurtureOverview } from '@/components/nurture/NurtureOverview'
import { ReassessDialog } from '@/components/nurture/ReassessDialog'
import { afterPartnerJoined, afterProcessorChanged, offerApplicationLink } from '@/components/messaging/fileTextRequests'
import { MissingFieldsDialog } from '@/components/loanfile/MissingFieldsDialog'
import { WorkflowPanel } from '@/components/loanfile/WorkflowPanel'
import { HoldDialog } from '@/components/pipeline/HoldDialog'
import { StageMenu } from '@/components/pipeline/StageMenu'
import { EditLostReason } from '@/components/pipeline/LostReasonDialog'
import { useStageChanger } from '@/components/pipeline/useStageChanger'
import { MessagesTab } from '@/components/messages/MessagesTab'
import { NotesTab } from '@/components/profile/NotesTab'
import { LOAN_INFO_PARTS, LoanInfoTab, OverviewCards, type LoanInfoPart } from '@/components/profile/OverviewTab'
import { ClosingDisclosureCard } from '@/components/closing/ClosingDisclosureCard'
import { TasksCard } from '@/components/profile/TasksCard'
import { PropertiesTab } from '@/components/profile/PropertiesTab'
import { FEATURES } from '@/lib/features'
import { AiAssistantTab } from '@/components/loanfile/AiAssistantTab'
import { AchievementStrip, LoanDatesCard } from '@/components/loanfile/LoanDates'
import { TeamMemberDialog } from '@/components/partners/TeamMemberDialog'
import { UrlaTab } from '@/components/urla/UrlaTab'
import { useLoanFile, useSaveTeamMember, useSetLoanOfficer, useStepTemplates, type TeamRole } from '@/lib/api/loanfile'
import { useSharePartnerView } from '@/lib/api/partnerCenter'
import { FileEstimatesCard } from '@/components/estimates/FileEstimatesCard'
import { FileAssistant } from '@/components/assistant/FileAssistant'
import { LettersTab } from '@/components/letters/LettersTab'
import { usePreapprovalLetters } from '@/lib/api/preapproval'
import { useDeleteLead } from '@/lib/api/closed'
import { useFilePeople, useThread } from '@/lib/api/messages'
import { useLoan, useOrgMembers, useSetPriority } from '@/lib/api/loans'
import { useProperties } from '@/lib/api/properties'
import { useOrganization, useProfile } from '@/lib/api/settings'
import type { LoanProfile } from '@/lib/api/types'
import { useApplication } from '@/lib/api/urla'
import { formatIsoDate, relativeTime, todayIso } from '@/lib/dates'
import { LOAN_TYPE_SHORT, keyFigures, qualifyingScore } from '@/lib/loanfile/metrics'
import { validateApplication } from '@/lib/loanfile/urla'
import { buildWorkflow, daysWaiting, milestoneView, OWNER_LABEL } from '@/lib/loanfile/workflow'
import { fullName } from '@/lib/pipeline/helpers'
import { parseLostReason } from '@/lib/pipeline/lostReason'
import { purposeLabel, stageLabel } from '@/lib/pipeline/stages'
import { pipelineFor, pipelineInfo } from '@/lib/pipeline/pipelines'
import { applicationSummary } from '@/lib/urla/summary'
import { useAuth } from '@/lib/auth/context'
import { useFileRole } from '@/lib/api/fileRole'
import type { PipelineStage } from '@/lib/pipeline/stages'
import { canProcess } from '@/lib/team/secondaryRoles'

const SECTIONS = ['overview', 'loaninfo', 'prequal', '1003', 'ai', 'documents', 'notes', 'messages', 'properties', 'letters', 'loans', 'conditions', 'myhome'] as const
type Section = (typeof SECTIONS)[number]
// Messages is off with the Inbox (2026-12-10) and MyHome with its switch (2026-12-13); their old ?tab= links open the Overview.
const switchedOn = (ids: Section[]) => ids.filter((id) => (id !== 'messages' || FEATURES.inbox) && (id !== 'myhome' || FEATURES.myHome))
const READY: Section[] = switchedOn(['overview', 'loaninfo', '1003', 'ai', 'documents', 'notes', 'messages', 'properties', 'letters', 'loans', 'conditions', 'myhome'])
// A file in Nurture shows the nurture view and no lender, pricing, estimate or closing tabs (Connor, 2026-11-16).
const NURTURE_SECTIONS: Section[] = switchedOn(['overview', 'myhome', '1003', 'documents', 'notes', 'messages', 'properties'])
/** A closed file drops Contract, Conditions and Letters (Connor, 2026-12-13); Documents is its Files tab. */
const CLOSED_SECTIONS: Section[] = switchedOn(['overview', 'myhome', 'loaninfo', '1003', 'ai', 'documents', 'loans', 'notes', 'messages'])

/** Team roles shown in the header, in order. The loan officer is the file's Assigned LO. */
const TEAM: { role: TeamRole | 'loan_officer'; label: string; group: string; purchaseOnly?: boolean; company?: boolean }[] = [
  { role: 'loan_officer', label: 'Loan Officer', group: 'Broker' },
  { role: 'processor', label: 'Processor', group: 'Broker' },
  { role: 'loa', label: 'LO Assistant', group: 'Broker' },
  { role: 'lender_ae', label: 'Account Exec', group: 'Lender', company: true },
  { role: 'title', label: 'Title', group: 'Contract', company: true },
  { role: 'buyer_agent', label: "Buyer's agent", group: 'Contract', purchaseOnly: true, company: true },
  { role: 'listing_agent', label: 'Listing agent', group: 'Contract', purchaseOnly: true, company: true },
]

/** The borrower's loan file. Loads the record, then hands off to the workspace. */
export function LoanPage() {
  const { loanId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const loan = useLoan(loanId)

  if (loan.isLoading) return <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
  if (loan.isError) {
    return (
      <Card>
        <EmptyState icon={TriangleAlertIcon} title="Couldn't load this record" description={loan.error.message} />
      </Card>
    )
  }
  if (!loan.data) {
    return (
      <Card>
        <EmptyState
          icon={SearchXIcon}
          title="Record not found"
          description="It may have been deleted, or it isn't assigned to you."
          action={<Button variant="outline" asChild><Link to="/pipeline">Back to pipeline</Link></Button>}
        />
      </Card>
    )
  }
  // Pricing is in Estimates now (Connor, 2026-12-14): the file's old pricing links open this borrower there.
  const tab = searchParams.get('tab')
  if (tab === 'estimates' || tab === 'fees' || tab === 'loan') {
    const next = new URLSearchParams(searchParams)
    next.delete('tab')
    if (next.get('view') === 'compare') {
      next.delete('view')
      next.set('mode', 'compare')
    }
    next.set('loan', loan.data.id)
    return <Navigate to={`/estimates?${next}`} replace />
  }
  // key: another borrower's file opens fresh, with its menu closed.
  return <LoanFileWorkspace key={loan.data.id} loan={loan.data} />
}

/** Sticky header (metrics, milestones, team), left file navigation, and the chosen section. */
function LoanFileWorkspace({ loan }: { loan: LoanProfile }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const app = useApplication(loan.id)
  const properties = useProperties(loan.id)
  const setPriority = useSetPriority(loan.id)
  const letters = usePreapprovalLetters(loan.id, loan.purpose === 'purchase')
  const organization = useOrganization()
  const originator = useProfile(loan.assignedLo?.id)
  const templates = useStepTemplates()
  const file = useLoanFile(loan.id)
  const members = useOrgMembers()
  const setLo = useSetLoanOfficer(loan.id)
  const saveTeam = useSaveTeamMember(loan.id, loan.organizationId)
  const sharePartner = useSharePartnerView(loan.id)
  const { requestChange, dialog } = useStageChanger()
  const { state } = useAuth()
  const navigate = useNavigate()
  const deleteLead = useDeleteLead()
  // Your role on THIS file (Connor, 2026-11-16): its processor works the file but doesn't delete it, change
  // its loan officer or move it to Lost or Closed. The database checks the same rule (file_role()).
  const fileRole = useFileRole(loan.id)
  const canDelete = fileRole.manageFile
  const lockedStages: PipelineStage[] = fileRole.manageFile ? [] : ['lost', 'closed']
  const [editing, setEditing] = useState(false)
  const [holding, setHolding] = useState(false)
  const [reassessing, setReassessing] = useState(false)
  // The header's "Loan details" fold (lender and loan numbers) is remembered per person on this computer; closed by default.
  const detailsKey = `mps-file-loan-details:${state.status === 'signedIn' ? state.user.id : 'anon'}`
  const [detailsOpen, setDetailsOpen] = useState(() => {
    try {
      return localStorage.getItem(detailsKey) === 'shown'
    } catch {
      return false
    }
  })
  const toggleDetails = () =>
    setDetailsOpen((open) => {
      try {
        localStorage.setItem(detailsKey, open ? 'hidden' : 'shown')
      } catch {
        // Private window: it just isn't remembered.
      }
      return !open
    })
  const selectedCash = useSelectedCashToClose(loan.details.pricingScenarioId)
  const [navCollapsed, setNavCollapsed] = useState(true)
  const [editLost, setEditLost] = useState(false)
  const [completing, setCompleting] = useState(false)
  // AI Fill (Connor, 2026-11-19): while its cards land, the 1003 count here ticks down with the section list.
  const fillAnim = useAiFillAnim()
  const [teamEdit, setTeamEdit] = useState<{ role: TeamRole; label: string; withCompany: boolean } | null>(null)

  const isPurchase = loan.purpose === 'purchase'
  const filePeople = useFilePeople(loan.id)
  const thread = useThread((filePeople.data ?? []).map((p) => p.id))
  const unread = (thread.data ?? []).filter((m) => m.direction === 'inbound' && !m.readAt).length
  const tab = searchParams.get('tab')
  // Conditions and Documents are one tab (Connor, 2026-11-13); old ?tab=conditions links open it at the conditions.
  // The Prequal tab is part of the 1003 now (Connor, 2026-11-16), so old ?tab=prequal links open the 1003.
  // The home is a part of Loan info & dates (Connor, 2026-12-13), so ?tab=properties opens it there; Nurture keeps its own tab.
  const toProperty = tab === 'properties' && loan.stage !== 'nurture'
  // Income and Contract are one tab, AI Assistant (Connor, 2026-12-14); ?tab=income and ?tab=contract open it at that part.
  const aiPart = tab === 'income' || tab === 'contract' ? tab : null
  const param = (aiPart ? 'ai' : toProperty ? 'loaninfo' : tab === 'conditions' ? 'documents' : tab === 'prequal' ? '1003' : tab) as Section | null
  const toConditions = tab === 'conditions'
  const closedFile = loan.stage === 'closed'
  const nurtureFile = loan.stage === 'nurture'
  const section: Section = param && READY.includes(param) && (param !== 'letters' || isPurchase) && (!closedFile || CLOSED_SECTIONS.includes(param)) && (!nurtureFile || NURTURE_SECTIONS.includes(param)) ? param : 'overview'
  const goTo = (next: string) => next === 'estimates' ? navigate(`/estimates?loan=${loan.id}`) : setSearchParams(next === 'overview' ? {} : { tab: next }, { replace: true })

  const name = fullName(loan.borrower)
  // The back link returns to the board this file shows on (Purchase, In Process, Nurture...).
  const home = pipelineFor(loan)
  // Nurture and Lost have their own pages; every other file goes back to the pipeline as it was left.
  const ownPage = home === 'nurture' || home === 'lost'
  const backTo = ownPage ? `/pipeline/${home}` : '/pipeline'
  const today = todayIso()
  const ready = app.data && properties.data
  const summary = ready ? applicationSummary(loan, app.data!, properties.data) : null
  const validation = ready ? validateApplication({ loan, app: app.data!, properties: properties.data!, organization: organization.data ?? null, originator: originator.data ?? null }) : null
  const missing1003 = fillAnim.counts ? Object.values(fillAnim.counts).reduce((a, b) => a + b, 0) : (validation?.totalMissing ?? 0)
  const creditScore = app.data ? qualifyingScore(app.data.borrowers.map((b) => b.estimatedCreditScore)) : null
  const stageSince = loan.stageChangedAt.slice(0, 10)
  const workflow =
    summary && validation && templates.data && file.data
      ? buildWorkflow(templates.data, file.data.marks, {
          purpose: loan.purpose,
          prequalReady: creditScore !== null && summary.qualifying.totalIncome > 0 && summary.housing !== null,
          urlaMissing: validation.totalMissing,
          urlaStarted: validation.sections.some((s) => s.started),
          hasContract: loan.details.contractDate !== null,
          hasLoanAmount: loan.details.loanAmount !== null,
          hasRate: loan.details.noteRate !== null,
          hasProgram: loan.details.programId !== null || loan.details.lenderName !== null,
          hasPreapprovalLetter: letters.data ? letters.data.length > 0 : undefined,
          stageSince,
        })
      : null
  const days = file.data ? daysWaiting(file.data.marks, stageSince, today) : 0
  const next = workflow?.next

  const memberName = (id: string | null) => members.data?.find((m) => m.id === id)?.name ?? null
  // The LO Assistant slot shows once someone in the company is an LO Assistant, or the file has one (Connor, 2026-11-17).
  const anyLoa = !!members.data?.some((m) => m.secondaryRoles?.includes('loa')) || !!file.data?.team.some((r) => r.role === 'loa')
  const team: TeamMember[] = TEAM.filter((t) => (!t.purchaseOnly || isPurchase) && (t.role !== 'loa' || anyLoa)).map((t) => {
    if (t.role === 'loan_officer') return { group: t.group, role: t.label, name: loan.assignedLo?.name ?? null, options: fileRole.manageFile ? members.data?.map((m) => m.name) : undefined }
    const record = file.data?.team.find((r) => r.role === t.role)
    const shown = record ? (memberName(record.profileId) ?? [record.name, record.company && `(${record.company})`].filter(Boolean).join(' ')) : null
    // The Processor slot lists people with the Processor role, primary or secondary (Connor, 2026-11-17), plus whoever is in it now.
    const processors = members.data?.filter((m) => canProcess(m) || m.id === record?.profileId).map((m) => m.name)
    if (t.role === 'loa') return { group: t.group, role: t.label, name: shown || null, options: members.data?.filter((m) => m.secondaryRoles?.includes('loa') && m.id !== loan.assignedLo?.id).map((m) => m.name) }
    // A Partner Center agent on this file: Share progress with agent (Connor, 2026-12-16).
    const share =
      FEATURES.partnerCenter && record?.partnerInCenter && (t.role === 'buyer_agent' || t.role === 'listing_agent')
        ? {
            on: record.partnerCanView,
            onChange: (on: boolean) =>
              sharePartner.mutate({ teamMemberId: record.id, on }, { onSuccess: () => toast.success(on ? `${shown}'s Partner Center now shows this file's progress` : `${shown} no longer sees this file`), onError: (e) => toast.error(e.message) }),
          }
        : undefined
    return { group: t.group, role: t.label, name: shown || null, options: t.role === 'processor' ? processors : undefined, allowCustom: true, share }
  })
  const roleFor = (label: string) => TEAM.find((t) => t.label === label)!
  const assign = (label: string, picked: string | null) => {
    const t = roleFor(label)
    const memberId = picked ? (members.data?.find((m) => m.name === picked)?.id ?? null) : null
    const done = { onSuccess: () => toast.success(picked ? `${label}: ${picked}` : `${label} unassigned`), onError: (e: Error) => toast.error(e.message) }
    if (t.role === 'loan_officer') {
      if (!fileRole.manageFile) return toast.error("Only this file's loan officer or an admin can change its loan officer.")
      setLo.mutate(memberId, done)
      return
    }
    // The Processor slot (Connor, 2026-11-16): the processor follows the borrowers in GHL and the intro text opens.
    const previous = t.role === 'processor' ? (file.data?.team.find((r) => r.role === 'processor')?.profileId ?? null) : null
    saveTeam.mutate(
      { role: t.role, member: picked ? { profileId: memberId, name: memberId ? null : picked } : null },
      {
        ...done,
        onSuccess: () => {
          done.onSuccess()
          if (t.role === 'processor') void afterProcessorChanged(loan.organizationId, loan.id, memberId, previous)
        },
      },
    )
  }
  const custom = (label: string) => {
    const t = roleFor(label)
    if (t.role === 'loan_officer') return
    setTeamEdit({ role: t.role, label, withCompany: !!t.company })
  }

  const allNav: FileNavItem[] = [
    { id: 'overview', label: 'Overview', icon: WorkflowIcon },
    // Everything about the loan on one screen: details, key dates, the home, title and insurance.
    ...(!nurtureFile ? [{ id: 'loaninfo', label: 'Loan info & dates', icon: ClipboardListIcon }] : []),
    { id: '1003', label: '1003', icon: FileTextIcon, marker: validation ? (missing1003 ? { type: 'count', value: missing1003 } : { type: 'complete' }) : undefined },
    // The income and contract readers on one page (Connor, 2026-12-14).
    { id: 'ai', label: 'AI Assistant', icon: SparklesIcon },
    { id: 'documents', label: closedFile ? 'Files' : 'Conditions', icon: FolderIcon, marker: closedFile ? undefined : loan.conditions.total && loan.conditions.cleared < loan.conditions.total ? { type: 'count', value: loan.conditions.total - loan.conditions.cleared } : loan.conditions.total ? { type: 'complete' } : undefined },
    ...(isPurchase ? [{ id: 'letters', label: 'Letters', icon: MailIcon }] : []),
    { id: 'notes', label: 'Notes', icon: NotebookPenIcon },
    ...(FEATURES.inbox ? [{ id: 'messages', label: 'Messages', icon: MessagesSquareIcon, marker: unread ? { type: 'count' as const, value: unread } : undefined }] : []),
    ...(nurtureFile ? [{ id: 'properties', label: 'Properties', icon: HomeIcon }] : []),
    // The primary borrower's MyHome: account, asks, reported payments and (nurture) goals.
    ...(FEATURES.myHome ? [{ id: 'myhome', label: 'MyHome', icon: SmartphoneIcon }] : []),
    // Closed files only: every loan this person is on.
    ...(closedFile ? [{ id: 'loans', label: 'Loans', icon: LayersIcon }] : []),
  ]
  const nav = closedFile
    ? CLOSED_SECTIONS.map((id) => allNav.find((n) => n.id === id)!).map((n) => (n.id === 'messages' ? n : { ...n, marker: undefined }))
    : nurtureFile
      ? NURTURE_SECTIONS.map((id) => allNav.find((n) => n.id === id)!).map((n) => (n.id === 'overview' ? { ...n, label: 'Nurture' } : n.id === 'documents' ? { ...n, marker: undefined } : n))
      : allNav

  // The compact header: status chip, key figures (each opens its tab), Change status and Delete.
  // Connor 2026-11-24: no "Loan open" / stage chip on open files (the progress bar shows the stage); closed, lost and Nurture keep one.
  const statusText = loan.stage === 'closed' ? 'Loan closed' : loan.stage === 'lost' ? 'Loan lost' : nurtureFile ? 'Nurture' : null
  // The header follows the stage: before a contract it's about qualifying; from Under contract on it adds the closing date and lender details.
  const underContract = ['under_contract', 'processing', 'underwriting', 'clear_to_close', 'closed'].includes(loan.stage)
  const allFigures = keyFigures(loan, summary, creditScore, selectedCash.data ?? null)
  const property = allFigures.find((f) => f.label === 'Property')
  const figures: KeyFigure[] = allFigures
    .filter((f) => f.label !== 'Property' && (f.label !== 'Est. closing' || underContract))
    // In Nurture only credit and DTI show: no loan amount, rate or cash to close.
    .filter((f) => !nurtureFile || f.label === 'Credit' || f.label === 'DTI front / back')
    .map((f) => ({
    label: f.label,
    value: f.value,
    note: f.note,
    tone: f.tone,
    title: f.title,
    onClick: (() => {
      // Open files keep the loan's figures on Loan info; the closing date is on its Dates part.
      const to = f.tab === 'overview' && nav.some((n) => n.id === 'loaninfo') ? 'loaninfo' : f.tab
      if (!to || (to !== 'estimates' && !nav.some((n) => n.id === (to === 'income' || (to === 'contract' && !closedFile) ? 'ai' : to)))) return undefined
      return to === 'loaninfo' && f.label === 'Est. closing' ? () => setSearchParams({ tab: 'loaninfo', part: 'dates' }, { replace: true }) : () => goTo(to)
    })(),
  }))
  const statusButton = (size: 'xs' | 'sm') => (
    <StageMenu
      stage={loan.stage}
      hide={lockedStages}
      onSelect={(stage) => requestChange({ id: loan.id, stage: loan.stage, borrowerName: name }, stage)}
      extra={
        loan.stage !== 'closed' && loan.stage !== 'lost' ? (
          <DropdownMenuItem onSelect={() => setHolding(true)}>
            <PauseCircleIcon />
            {loan.onHoldAt ? 'On hold: change or release…' : 'Put on hold…'}
          </DropdownMenuItem>
        ) : undefined
      }
    >
      <Button size={size}>
        Change status
        <ChevronDownIcon />
      </Button>
    </StageMenu>
  )
  const toZuop = useSendLeadToZuop()
  const sendToZuop = async () => {
    if (!loan.borrower) return
    if (!(await confirmAction(`Send ${name} to Zuop as a new lead? Zuop gets their name, email, phone and this loan's basics. If Zuop already has them, MPS-HQ links that lead instead of making a second one.`, { confirmLabel: 'Send to Zuop' }))) return
    toZuop.mutate({ contactId: loan.borrower.id, loanId: loan.id }, { onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)), onError: (e) => toast.error(e.message) })
  }
  const deleteFile = async () => {
    const ok = await confirmAction(
      `Delete ${name}'s ${purposeLabel(loan.purpose)} file, with its tasks, documents and 1003? People on it who have no other file are deleted too, with their notes. This can't be undone.`,
      { confirmLabel: 'Delete file', destructive: true },
    )
    if (!ok) return
    deleteLead.mutate(
      { loanId: loan.id, organizationId: loan.organizationId },
      {
        onSuccess: () => {
          toast.success(`${name}'s file deleted`)
          navigate(backTo)
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }

  // Remount the Overview form after its saved values change, so it shows what was saved.
  const { subjectPropertyId, ...savedDetails } = loan.details
  void subjectPropertyId

  return (
    <div className="file-page">
      <CompactHeader
        borrowerName={name}
        backTo={closedFile ? '/closed-loans' : backTo}
        backLabel={closedFile ? 'Closed loans' : ownPage ? pipelineInfo(home).label : 'Pipeline'}
        chips={
          <>
            <button
              type="button"
              aria-pressed={loan.priority}
              disabled={setPriority.isPending}
              onClick={() => setPriority.mutate(!loan.priority, { onError: (e) => toast.error(e.message) })}
              title={loan.priority ? 'Priority lead (click to remove)' : 'Mark as a Priority lead'}
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-amber-500"
            >
              <StarIcon className={cn('size-4', loan.priority && 'fill-amber-400 text-amber-500')} />
            </button>
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[0.7rem] font-medium">{[purposeLabel(loan.purpose), loan.details.mortgageType ? LOAN_TYPE_SHORT[loan.details.mortgageType] : null].filter(Boolean).join(' · ')}</span>
            {statusText && (
              <span
                className={cn('rounded-md px-1.5 py-0.5 text-[0.7rem] font-medium', loan.stage === 'lost' ? 'bg-destructive/10 text-destructive' : closedFile ? 'bg-emerald-50 text-emerald-700' : 'bg-primary/10 text-primary')}
                title={`In ${stageLabel(loan.stage)} since ${formatIsoDate(stageSince)} (${relativeTime(loan.stageChangedAt)})`}
              >
                {statusText}
              </span>
            )}
            {loan.onHoldAt && (
              <button type="button" onClick={() => setHolding(true)} className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[0.7rem] font-medium text-amber-900 hover:bg-amber-100" title={loan.holdReason ? `On hold: ${loan.holdReason}` : 'On hold'}>
                On hold
              </button>
            )}
            {fileRole.role === 'processor' && (
              <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[0.7rem] font-medium text-amber-800" title="You are this file's processor. The loan officer approves messages, changes the loan officer and moves it to Lost or Closed.">
                Processing for {fileRole.loName ?? 'the loan officer'}
              </span>
            )}
            {fileRole.role === 'loa' && (
              <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[0.7rem] font-medium text-amber-800" title="You are this file's LO Assistant. The loan officer owns it, moves its stage and approves messages.">
                LO Assistant for {fileRole.loName ?? 'the loan officer'}
              </span>
            )}
          </>
        }
        subline={
          <>
            <button type="button" onClick={() => goTo('properties')} title={property?.title} className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground hover:text-foreground">
              <HomeIcon className="size-3.5 shrink-0" />
              <span className="truncate">{property?.value ?? 'TBD'}</span>
            </button>
            {underContract && !nurtureFile && <LoanNumberChips loanId={loan.id} />}
          </>
        }
        details={!underContract && !nurtureFile ? <LoanNumberChips loanId={loan.id} /> : undefined}
        detailsOpen={detailsOpen}
        onToggleDetails={toggleDetails}
        actions={
          <>
            {nurtureFile && (
              <Button size="sm" variant="outline" onClick={() => setReassessing(true)} title="Ready to look again? Review their progress and move the file back to New lead">
                <RotateCcwIcon />
                Reassess for Prequalification
              </Button>
            )}
            {!closedFile && !nurtureFile && (
              <Button size="sm" variant="outline" onClick={() => navigate(`/estimates?loan=${loan.id}`)} title="Estimate, quick quote or comparison with this borrower's numbers">
                <CalculatorIcon />
                Estimates
              </Button>
            )}
            {statusButton('xs')}
            <OverflowMenu>
              <DropdownMenuItem onSelect={() => setEditing(true)}>
                <PencilIcon />
                Edit file…
              </DropdownMenuItem>
              {FEATURES.uploadLinks && !closedFile && (
                <DropdownMenuItem onSelect={() => openRequestDocuments(loan.id)}>
                  <FileUpIcon />
                  Request documents…
                </DropdownMenuItem>
              )}
              {/* The loan application link with the LO's NMLS # (Connor, 2026-11-16): the primary borrower's intro text. Co-borrowers: Messages tab. */}
              {FEATURES.borrowerApplication && !closedFile && loan.stage !== 'lost' && loan.borrower && (
                <DropdownMenuItem onSelect={() => void offerApplicationLink(loan.id, loan.borrower!.id)}>
                  <FileTextIcon />
                  Send application link…
                </DropdownMenuItem>
              )}
              {/* Zuop CRM by hand only (Connor, 2026-12-11): the primary borrower as a lead. */}
              {FEATURES.zuopSend && !closedFile && loan.stage !== 'lost' && loan.borrower && (
                <DropdownMenuItem disabled={toZuop.isPending} onSelect={() => void sendToZuop()}>
                  <SendIcon />
                  Send to Zuop CRM…
                </DropdownMenuItem>
              )}
              {/* The guided intake call (LO Assistant step 4, Connor 2026-11-17). */}
              {FEATURES.intakeInterview && !closedFile && loan.stage !== 'lost' && (
                <DropdownMenuItem onSelect={() => navigate(`/loans/${loan.id}/intake`)}>
                  <ClipboardListIcon />
                  Intake interview
                </DropdownMenuItem>
              )}
              {canDelete && (
                <DropdownMenuItem variant="destructive" disabled={deleteLead.isPending} onSelect={() => void deleteFile()}>
                  <Trash2Icon />
                  Delete file…
                </DropdownMenuItem>
              )}
            </OverflowMenu>
          </>
        }
        figures={figures}
        progress={
          file.data && !closedFile && !nurtureFile && loan.stage !== 'lost' ? (
            <div className="flex min-w-0 items-center gap-3">
              <StageMenu stage={loan.stage} hide={lockedStages} onSelect={(stage) => requestChange({ id: loan.id, stage: loan.stage, borrowerName: name }, stage)}>
                <ChevronProgress
                  milestones={milestoneView(file.data.milestones).map((m) => ({ label: m.label, state: m.state, date: m.date ? formatIsoDate(m.date) : null }))}
                  current={stageLabel(loan.stage)}
                />
              </StageMenu>
              {next && (
                <span className="hidden min-w-0 truncate rounded-md border border-primary/20 px-1.5 py-0.5 text-[0.7rem] text-primary sm:inline" title="Next step">
                  Next: {next.name} · {OWNER_LABEL[next.owner]} · {days}d
                </span>
              )}
            </div>
          ) : null
        }
        team={<TeamChip members={team} onAssign={assign} onCustom={custom} />}
        notice={
          loan.stage === 'lost' && loan.lostReason ? (
            <div className="rounded-md border border-destructive/20 bg-destructive/5 px-2.5 py-1 text-xs">
              {parseLostReason(loan.lostReason).outcome ? null : <span className="font-medium">Lost: </span>}
              {loan.lostReason}
              {!lockedStages.includes('lost') && (
                <button type="button" className="ml-2 text-primary hover:underline" onClick={() => setEditLost(true)}>
                  Edit reason
                </button>
              )}
              {editLost && <EditLostReason loanId={loan.id} name={name} reason={loan.lostReason} onClose={() => setEditLost(false)} />}
            </div>
          ) : null
        }
        slim={{ status: statusText, figures: figures.filter((f) => ['Loan amount', 'Rate', 'Cash to close'].includes(f.label)), action: statusButton('xs') }}
      />

      <div className="mt-2 flex flex-col gap-2 md:flex-row md:gap-3">
        <FileNav items={nav} active={section} onSelect={goTo} collapsed={navCollapsed} onToggleCollapsed={() => setNavCollapsed((c) => !c)} />
        <div className="min-w-0 flex-1 space-y-3">
          {section === 'overview' && (
            <>
              {/* The final CD at Approved / CTC, and on a closed file for a corrected one (outside OverviewTab, which remounts when the loan changes). */}
              {(loan.stage === 'clear_to_close' || closedFile) && <ClosingDisclosureCard loan={loan} />}
              {closedFile && (
                <>
                  <ClosedLoanCard loan={loan} />
                  <div className="grid items-start gap-3 xl:grid-cols-2">
                    <FileEstimatesCard loan={loan} />
                    <TasksCard loanId={loan.id} organizationId={loan.organizationId} />
                  </div>
                </>
              )}
              {nurtureFile && app.data && properties.data && (
                <NurtureOverview loan={loan} app={app.data} properties={properties.data} realtor={file.data?.team.find((r) => r.role === 'buyer_agent')?.name ?? null} onGoToTab={goTo} />
              )}
              {nurtureFile && <FileEstimatesCard loan={loan} hideEmpty />}
              {!closedFile && !nurtureFile && loan.stage !== 'lost' && workflow && file.data && <AchievementStrip loan={loan} workflow={workflow} file={file.data} onOpen={() => setSearchParams({ tab: 'loaninfo', part: 'dates' }, { replace: true })} />}
              <div className="grid items-start gap-3 xl:grid-cols-2 2xl:grid-cols-3">
              {!closedFile && !nurtureFile && (workflow ? (
                <WorkflowPanel workflow={workflow} loanId={loan.id} organizationId={loan.organizationId} days={days} onOpenSection={goTo} onCompleteFields={() => setCompleting(true)} />
              ) : templates.isError || file.isError ? (
                <p className="text-sm text-destructive">{(templates.error ?? file.error)?.message}</p>
              ) : (
                <p className="text-sm text-muted-foreground">Loading workflow…</p>
              ))}
              {!closedFile && !nurtureFile && <OverviewCards loan={loan} />}
              </div>
            </>
          )}
          {section === 'loaninfo' && (
            <LoanInfoTab
              key={JSON.stringify(savedDetails)}
              loan={loan}
              onGoToTab={goTo}
              part={toProperty ? 'property' : LOAN_INFO_PARTS.find((p) => p.id === searchParams.get('part'))?.id ?? 'loan'}
              dates={workflow && file.data ? <LoanDatesCard loan={loan} workflow={workflow} file={file.data} onMarkClosed={fileRole.manageFile && !closedFile && loan.stage !== 'lost' ? () => void requestChange({ id: loan.id, stage: loan.stage, borrowerName: name }, 'closed') : undefined} /> : null}
              property={<PropertiesTab loan={loan} />}
              onPart={(p: LoanInfoPart) => setSearchParams(p === 'loan' ? { tab: 'loaninfo' } : { tab: 'loaninfo', part: p }, { replace: true })}
            />
          )}
          {section === '1003' && <UrlaTab loan={loan} validation={validation} onCompleteFields={() => setCompleting(true)} />}
          {section === 'ai' && <AiAssistantTab loan={loan} contract={isPurchase && !closedFile} scrollTo={aiPart} />}
          {section === 'letters' && isPurchase && <LettersTab loan={loan} />}
          {section === 'documents' && (
            <div className="space-y-3">
              {!closedFile && <ConditionsSection loan={loan} step={workflow?.steps.find((s) => s.key === 'conditions') ?? null} scrollTo={toConditions} />}
              <DocumentsTab loan={loan} />
            </div>
          )}
          {section === 'notes' && <NotesTab loan={loan} />}
          {section === 'messages' && <MessagesTab loan={loan} />}
          {section === 'properties' && nurtureFile && <PropertiesTab loan={loan} />}
          {section === 'loans' && closedFile && <LoansTab loan={loan} />}
          {section === 'myhome' && <MyHomeTab loan={loan} />}
        </div>
      </div>

      {validation && completing && (
        <MissingFieldsDialog
          validation={validation}
          open
          onOpenChange={setCompleting}
          loanId={loan.id}
          onOpenSection={(anchor) => {
            goTo('1003')
            // Wait for the 1003 to render, then scroll to the section.
            setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400)
          }}
        />
      )}
      {holding && <HoldDialog loan={loan} onClose={() => setHolding(false)} />}
      {reassessing && <ReassessDialog loanId={loan.id} borrowerName={name} onClose={() => setReassessing(false)} />}
      {editing && <EditLeadDialog loan={loan} ariveLoanNumber={loan.details.ariveLoanNumber} open={editing} onOpenChange={setEditing} lockLo={!fileRole.manageFile} />}
      {teamEdit && (
        <TeamMemberDialog
          role={teamEdit.role}
          label={teamEdit.label}
          withCompany={teamEdit.withCompany}
          record={file.data?.team.find((r) => r.role === teamEdit.role) ?? null}
          saving={saveTeam.isPending}
          onClose={() => setTeamEdit(null)}
          onSave={(member) =>
            saveTeam.mutate(
              { role: teamEdit.role, member },
              {
                onSuccess: (partnerId) => {
                  toast.success(`${teamEdit.label} saved`)
                  setTeamEdit(null)
                  // A partner new on this file: add them to GoHighLevel (if they aren't there) and offer the intro text.
                  if (partnerId) void afterPartnerJoined(loan.organizationId, loan.id, partnerId)
                },
                onError: (e) => toast.error(e.message),
              },
            )
          }
        />
      )}
      {dialog}
      {FEATURES.uploadLinks && <RequestDocumentsHost loan={loan} />}
      {FEATURES.assistant && <FileAssistant loanId={loan.id} borrowerName={name} />}
    </div>
  )
}

/** Conditions, with the file's Files under them; an old Conditions link scrolls here. */
function ConditionsSection({ loan, step, scrollTo }: { loan: LoanProfile; step: Parameters<typeof ConditionsTab>[0]['step']; scrollTo: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (scrollTo) ref.current?.scrollIntoView({ block: 'start' })
  }, [scrollTo])
  return (
    <div ref={ref} className="scroll-mt-20">
      <ConditionsTab loan={loan} step={step} />
    </div>
  )
}
