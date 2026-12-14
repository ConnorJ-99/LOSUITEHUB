import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { DownloadIcon, FileTextIcon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Card, DateInput, EmptyState, Select, ToggleChip } from '@/components/shared'
import { EditLostReason } from '@/components/pipeline/LostReasonDialog'
import { SectionTable } from '@/components/reports/SectionTable'
import { useAuditFiles, useAuditRecords } from '@/lib/api/audit'
import { useOrganization } from '@/lib/api/settings'
import { useAuth } from '@/lib/auth/context'
import { formatIsoDate, todayIso } from '@/lib/dates'
import { downloadBlob, downloadText } from '@/lib/download'
import { toCsv } from '@/lib/import/csv'
import { PERIODS, periodRange, type PeriodId } from '@/lib/metrics/business'
import { lostOutcomeLabel, lostReasonProblem, parseLostReason } from '@/lib/pipeline/lostReason'
import { auditDay, auditFiles, auditMissing, auditSections, missingCounts, NO_RECORDS, type AuditFile } from '@/lib/reports/audit'
import { cellText } from '@/lib/reports/cellText'
import { reportCsv } from '@/lib/reports/pipelineReport'

const ALL = 'all'

/**
 * Reports → Audit (Connor, 2026-12-14): every closed and lost file in a date
 * range, what each is missing, and the records behind it, as a CSV or PDF.
 * Pick a file to see and export only that one. Read only, except correcting a
 * lost reason.
 */
export function AuditReportPage() {
  const { state } = useAuth()
  const all = useAuditFiles()
  const org = useOrganization()
  const today = todayIso()
  const [period, setPeriod] = useState<PeriodId>('ytd')
  const [range, setRange] = useState(() => periodRange('ytd', today))
  const [loId, setLoId] = useState<string | null>(null)
  const [stage, setStage] = useState<'closed' | 'lost' | null>(null)
  const [gapsOnly, setGapsOnly] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [tab, setTab] = useState('stages')
  const [fixing, setFixing] = useState<AuditFile | null>(null)
  const [busy, setBusy] = useState(false)
  const seesAll = state.status === 'signedIn' && state.user.role === 'admin'
  const problem = range.from > range.to ? 'The "from" is after the "to".' : null

  const files = useMemo(() => (problem ? [] : auditFiles(all.data ?? [], { ...range, loId, stage })), [all.data, range, loId, stage, problem])
  const records = useAuditRecords(useMemo(() => files.map((f) => f.id), [files]))
  const kept = records.data ?? NO_RECORDS
  const missing = useMemo(() => new Map(files.map((f) => [f.id, auditMissing(f, kept)])), [files, kept])
  const complete = files.filter((f) => !missing.get(f.id)!.length).length
  const gaps = missingCounts([...missing.values()])
  const listed = gapsOnly ? files.filter((f) => missing.get(f.id)!.length) : files
  const one = listed.find((f) => f.id === picked) ?? null
  const inScope = useMemo(() => (one ? [one] : listed), [one, listed])
  const trail = useMemo(() => auditSections(inScope, kept).filter((s) => s.id !== 'files'), [inScope, kept])
  const shown = trail.find((s) => s.id === tab) ?? trail[0]

  const los = useMemo(() => [...new Map((all.data ?? []).filter((f) => f.loId).map((f) => [f.loId!, f.loName ?? 'Unknown'])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all.data])
  const loName = loId === 'none' ? 'Unassigned files' : loId ? (los.find(([id]) => id === loId)?.[1] ?? 'Unknown') : seesAll ? 'Everyone' : 'Every file you can see'
  const dates = `${formatIsoDate(range.from)} to ${formatIsoDate(range.to)}`
  const scope = one ? one.borrower : `${stage === 'closed' ? 'Closed files' : stage === 'lost' ? 'Lost files' : 'Closed and lost files'}${gapsOnly ? ' missing something' : ''}`
  const fileName = one ? `audit-${one.borrower.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${auditDay(one)}` : `audit-${range.from}-to-${range.to}`
  const ready = !problem && inScope.length > 0 && records.isSuccess

  const exportCsv = () =>
    downloadText(`${fileName}.csv`, toCsv(reportCsv(auditSections(inScope, kept, { details: true }), [['Audit report', one ? one.borrower : dates], ['Files', scope], ['Loan officer', one ? (one.loName ?? 'Unassigned') : loName], ['Made on', today]])), 'text/csv')

  const exportPdf = async () => {
    setBusy(true)
    try {
      const { reportPdf } = await import('@/components/pdf/render')
      const company = [org.data?.name ?? 'MPS Mortgage LLC', org.data?.nmls ? `NMLS #${org.data.nmls}` : null].filter(Boolean).join(' · ')
      // One file gets its loan details as a list; a range has them in the CSV.
      const sections = auditSections(inScope, kept, { details: !!one }).map((s) =>
        one && s.id === 'details' ? { ...s, columns: [{ label: 'Field', kind: 'text' as const, width: 1 }, { label: 'On file', kind: 'text' as const, width: 4 }], rows: s.columns.map((c, i) => [c.label, s.rows[0][i]]) } : s,
      )
      const blob = await reportPdf({
        title: one ? `Audit file: ${one.borrower}` : 'Audit report',
        company,
        meta: [one ? `${one.stage === 'closed' ? 'Closed' : lostOutcomeLabel(one.lostReason)} ${formatIsoDate(auditDay(one))}` : dates, one ? `Loan officer: ${one.loName ?? 'Unassigned'}` : `${scope} · ${loName}`, `Made ${formatIsoDate(today)}`],
        sections: sections.map((s) => ({ ...s, totalRow: false, rows: s.rows.map((r) => r.map((c, i) => cellText(c, s.columns[i].kind))) })),
      })
      downloadBlob(`${fileName}.pdf`, blob)
    } catch (e) {
      toast.error(`The PDF couldn't be made: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const pick = (id: PeriodId) => {
    setPeriod(id)
    if (id !== 'custom') setRange(periodRange(id, today))
  }
  const setDate = (patch: Partial<typeof range>) => (setPeriod('custom'), setRange({ ...range, ...patch }))

  return (
    <div className="space-y-3">
      <div className="dense flex flex-wrap items-end gap-2">
        <div className="w-36">
          <Select label="Period" value={period} options={PERIODS.map((p) => ({ value: p.id, label: p.label }))} onChange={(v) => pick(v as PeriodId)} />
        </div>
        <div className="w-36">
          <DateInput label="From" value={range.from} onChange={(from) => from && setDate({ from })} error={problem ?? undefined} />
        </div>
        <div className="w-36">
          <DateInput label="To" value={range.to} onChange={(to) => to && setDate({ to })} />
        </div>
        <div className="w-44">
          <Select
            label="Loan officer"
            value={loId ?? ALL}
            options={[{ value: ALL, label: 'Everyone' }, ...los.map(([value, label]) => ({ value, label })), ...((all.data ?? []).some((f) => !f.loId) ? [{ value: 'none', label: 'Unassigned' }] : [])]}
            onChange={(v) => setLoId(v === ALL ? null : v)}
          />
        </div>
        <div className="w-40">
          <Select label="Files" value={stage ?? ALL} options={[{ value: ALL, label: 'Closed and lost' }, { value: 'closed', label: 'Closed' }, { value: 'lost', label: 'Lost' }]} onChange={(v) => setStage(v === ALL ? null : (v as 'closed' | 'lost'))} />
        </div>
        <ToggleChip label="Missing something only" pressed={gapsOnly} onChange={setGapsOnly} className="mb-0.5" />
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Export {one ? one.borrower : `${inScope.length} file${inScope.length === 1 ? '' : 's'}`}:</span>
          <Button variant="outline" onClick={exportCsv} disabled={!ready}>
            <DownloadIcon />
            CSV
          </Button>
          <Button onClick={() => void exportPdf()} disabled={!ready || busy || org.isLoading}>
            <FileTextIcon />
            {busy ? 'Making…' : 'PDF'}
          </Button>
        </div>
      </div>

      {all.isLoading ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
      ) : all.isError || records.isError ? (
        <EmptyState title="The audit could not load" description={(all.error ?? records.error)!.message} />
      ) : problem ? (
        <EmptyState title="Check the dates" description={problem} />
      ) : files.length === 0 ? (
        <EmptyState title="No files" description="No files closed or were lost in these dates." />
      ) : (
        <>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span>
              <strong className="text-foreground tabular-nums">{records.isSuccess ? complete : '…'}</strong> of {files.length} files complete
            </span>
            {records.isSuccess && gaps.map((g) => (
              <span key={g.label} className="text-amber-700">
                <span className="tabular-nums">{g.count}</span> {g.label}
              </span>
            ))}
            {!seesAll && <span>Only the files your login can see. The Admin login sees the whole company.</span>}
          </p>

          <Card contentClassName="px-0">
            <div className="max-h-[42vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
                  <tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:text-left [&>th]:font-medium [&>th]:whitespace-nowrap">
                    <th>Date</th>
                    <th>Borrower</th>
                    <th className="hidden sm:table-cell">Outcome</th>
                    <th className="hidden lg:table-cell">Loan officer</th>
                    <th>Missing</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {listed.map((f) => {
                    const gap = missing.get(f.id)!
                    return (
                      <tr key={f.id} aria-selected={f.id === one?.id} className={cn('cursor-pointer hover:bg-muted/40 [&>td]:px-3 [&>td]:py-1.5', f.id === one?.id && 'bg-primary/5')} onClick={() => setPicked(f.id === one?.id ? null : f.id)}>
                        <td className="whitespace-nowrap tabular-nums">{formatIsoDate(auditDay(f))}</td>
                        <td>
                          <Link to={`/loans/${f.id}`} className="font-medium text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                            {f.borrower}
                          </Link>
                        </td>
                        <td className="hidden whitespace-nowrap sm:table-cell">{f.stage === 'closed' ? 'Closed' : lostOutcomeLabel(f.lostReason)}</td>
                        <td className="hidden whitespace-nowrap lg:table-cell">{f.loName ?? 'Unassigned'}</td>
                        <td>
                          {!records.isSuccess ? '…' : gap.length ? <span className="text-amber-700">{gap.join(' · ')}</span> : <span className="text-muted-foreground">Complete</span>}
                          {f.stage === 'lost' && (
                            <button
                              type="button"
                              className="ml-2 text-xs text-primary hover:underline"
                              onClick={(e) => {
                                e.stopPropagation()
                                setFixing(f)
                              }}
                            >
                              {lostReasonProblem(parseLostReason(f.lostReason)) ? 'Fix reason' : 'Edit reason'}
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {listed.length === 0 && <p className="px-3 py-4 text-sm text-muted-foreground">Nothing is missing.</p>}
            </div>
          </Card>

          <Card>
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="inline-flex flex-wrap rounded-lg bg-muted p-0.5" role="tablist" aria-label="Records">
                {trail.map((s) => (
                  <button key={s.id} type="button" role="tab" aria-selected={s.id === shown.id} onClick={() => setTab(s.id)} className={cn('rounded-md px-3 py-1 text-sm', s.id === shown.id ? 'bg-card font-semibold text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                    {s.title} <span className="tabular-nums">{records.isSuccess ? s.rows.length : '…'}</span>
                  </button>
                ))}
              </div>
              {one ? (
                <button type="button" className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary" onClick={() => setPicked(null)}>
                  {one.borrower} only
                  <XIcon className="size-3" />
                </button>
              ) : (
                <p className="text-xs text-muted-foreground">{shown.note} Click a file above to see only that one.</p>
              )}
            </div>
            <div className="max-h-[42vh] overflow-y-auto">{records.isSuccess ? <SectionTable section={shown} /> : <p className="py-2 text-sm text-muted-foreground">Loading…</p>}</div>
          </Card>
        </>
      )}
      {fixing && <EditLostReason loanId={fixing.id} name={fixing.borrower} reason={fixing.lostReason} onClose={() => setFixing(null)} />}
    </div>
  )
}
