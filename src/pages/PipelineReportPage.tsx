import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { DownloadIcon, FileTextIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Card, DateInput, EmptyState, Select } from '@/components/shared'
import { usePipelineReportData } from '@/lib/api/pipelineReport'
import { useOrganization } from '@/lib/api/settings'
import { useAuth } from '@/lib/auth/context'
import { formatIsoDate, todayIso } from '@/lib/dates'
import { downloadBlob, downloadText } from '@/lib/download'
import { formatCurrency, formatPercent } from '@/lib/format'
import { toCsv } from '@/lib/import/csv'
import { PERIODS, periodRange, type PeriodId } from '@/lib/metrics/business'
import { pipelineReport, reportCsv, reportSections, type CellKind, type ReportSection } from '@/lib/reports/pipelineReport'

const ALL = 'all'
const LISTS = ['opened', 'closed', 'lost', 'active'] as const
type ListId = (typeof LISTS)[number]

const cellText = (value: string | number | null, kind: CellKind): string => {
  if (value === null || value === '') return '—'
  if (kind === 'date') return formatIsoDate(String(value))
  if (kind === 'money') return formatCurrency(Number(value))
  if (kind === 'rate') return formatPercent(Number(value), 3)
  return String(value)
}

/**
 * Reports → Pipeline (Connor, 2026-12-14): for a date range and loan officer,
 * the active pipeline by stage, files opened, closed and lost with reasons,
 * and average days in each stage, as a CSV or PDF. Read only.
 */
export function PipelineReportPage() {
  const { state } = useAuth()
  const data = usePipelineReportData()
  const org = useOrganization()
  const today = todayIso()
  const [period, setPeriod] = useState<PeriodId>('this_month')
  const [range, setRange] = useState(() => periodRange('this_month', today))
  const [loId, setLoId] = useState<string | null>(null)
  const [list, setList] = useState<ListId>('opened')
  const [busy, setBusy] = useState(false)
  const seesAll = state.status === 'signedIn' && state.user.role === 'admin'

  const files = useMemo(() => data.data?.files ?? [], [data.data])
  const los = useMemo(() => [...new Map(files.filter((f) => f.loId).map((f) => [f.loId!, f.loName ?? 'Unknown'])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [files])
  const report = useMemo(() => pipelineReport(files, data.data?.moves ?? [], { ...range, loId }, today), [files, data.data, range, loId, today])
  const sections = useMemo(() => reportSections(report), [report])
  const section = (id: ReportSection['id']) => sections.find((s) => s.id === id)!
  const problem = range.from > range.to ? 'The "from" is after the "to".' : null

  const loName = loId === 'none' ? 'Unassigned files' : loId ? (los.find(([id]) => id === loId)?.[1] ?? 'Unknown') : seesAll ? 'Everyone' : 'Every file you can see'
  const dates = `${formatIsoDate(range.from)} to ${formatIsoDate(range.to)}`
  const fileName = `pipeline-report-${range.from}-to-${range.to}`

  const exportCsv = () =>
    downloadText(
      `${fileName}.csv`,
      toCsv(reportCsv(sections, [['Pipeline report', dates], ['Loan officer', loName], ['Active pipeline as of', report.asOf], ['Made on', today]])),
      'text/csv',
    )

  const exportPdf = async () => {
    setBusy(true)
    try {
      const { reportPdf } = await import('@/components/pdf/render')
      const company = [org.data?.name ?? 'MPS Mortgage LLC', org.data?.nmls ? `NMLS #${org.data.nmls}` : null].filter(Boolean).join(' · ')
      const blob = await reportPdf({
        title: 'Pipeline report',
        company,
        meta: [dates, `Loan officer: ${loName}`, `Made ${formatIsoDate(today)}`],
        sections: sections.map((s) => ({ ...s, totalRow: s.id === 'stages', rows: s.rows.map((r) => r.map((c, i) => (s.id === 'stages' && c === null ? '' : cellText(c, s.columns[i].kind)))) })),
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
  const ready = data.isSuccess && !problem
  const counts: Record<ListId, number> = { opened: report.opened.length, closed: report.closed.length, lost: report.lost.length, active: report.active.length }
  const volume = report.closed.reduce((s, c) => s + (c.file.loanAmount ?? 0), 0)

  return (
    <div className="space-y-3">
      <div className="dense flex flex-wrap items-end gap-2">
        <div className="w-40">
          <Select label="Period" value={period} options={PERIODS.map((p) => ({ value: p.id, label: p.label }))} onChange={(v) => pick(v as PeriodId)} />
        </div>
        <div className="w-40">
          <DateInput label="From" value={range.from} onChange={(from) => from && setDate({ from })} error={problem ?? undefined} />
        </div>
        <div className="w-40">
          <DateInput label="To" value={range.to} onChange={(to) => to && setDate({ to })} />
        </div>
        <div className="w-52">
          <Select
            label="Loan officer"
            value={loId ?? ALL}
            options={[{ value: ALL, label: 'Everyone' }, ...los.map(([value, label]) => ({ value, label })), ...(files.some((f) => !f.loId) ? [{ value: 'none', label: 'Unassigned' }] : [])]}
            onChange={(v) => setLoId(v === ALL ? null : v)}
          />
        </div>
        <p className="w-full pb-1 lg:w-auto lg:min-w-0 lg:flex-1 text-xs text-muted-foreground">{seesAll ? 'Every file in the company.' : 'Only the files your login can see. The Admin login sees the whole company.'} Each file counts under its loan officer today.</p>
        <Button variant="outline" onClick={exportCsv} disabled={!ready}>
          <DownloadIcon />
          CSV
        </Button>
        <Button onClick={() => void exportPdf()} disabled={!ready || busy || org.isLoading}>
          <FileTextIcon />
          {busy ? 'Making…' : 'PDF'}
        </Button>
      </div>

      {data.isLoading ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
      ) : data.isError ? (
        <EmptyState title="The report could not load" description={data.error.message} />
      ) : problem ? (
        <EmptyState title="Check the dates" description={problem} />
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card title={`Active pipeline by stage, ${report.asOf === today ? 'today' : `end of ${formatIsoDate(report.asOf)}`}`} description={section('stages').note}>
              <SectionTable section={section('stages')} totalRow />
            </Card>
            <Card title={section('reasons').title} description={section('reasons').note}>
              <SectionTable section={section('reasons')} />
            </Card>
          </div>

          <Card>
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="inline-flex flex-wrap rounded-lg bg-muted p-0.5" role="tablist" aria-label="Files">
                {LISTS.map((id) => (
                  <button key={id} type="button" role="tab" aria-selected={id === list} onClick={() => setList(id)} className={cn('rounded-md px-3 py-1 text-sm', id === list ? 'bg-card font-semibold text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                    {section(id).title} <span className="tabular-nums">{counts[id]}</span>
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {section(list).note}
                {list === 'closed' && counts.closed > 0 && ` ${formatCurrency(volume)} in all.`}
              </p>
            </div>
            <SectionTable section={section(list)} />
          </Card>
        </>
      )}
    </div>
  )
}

/** One section as a table; a borrower's name opens their file. */
function SectionTable({ section: s, totalRow }: { section: ReportSection; totalRow?: boolean }) {
  if (!s.rows.length) return <p className="py-2 text-sm text-muted-foreground">{s.empty}</p>
  const align = (kind: CellKind) => (kind === 'text' || kind === 'date' ? 'text-left' : 'text-right tabular-nums')
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-xs text-muted-foreground">
            {s.columns.map((c) => (
              <th key={c.label} className={cn('px-2 py-1 font-medium whitespace-nowrap', align(c.kind))}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {s.rows.map((row, i) => {
            const last = totalRow && i === s.rows.length - 1
            return (
              <tr key={s.fileIds?.[i] ?? i} className={last ? 'font-semibold' : undefined}>
                {row.map((cell, j) => {
                  const c = s.columns[j]
                  const text = last && cell === null ? '' : cellText(cell, c.kind)
                  return (
                    <td key={c.label} className={cn('px-2 py-1', align(c.kind), c.kind !== 'text' && 'whitespace-nowrap')}>
                      {c.label === 'Borrower' && s.fileIds ? (
                        <Link to={`/loans/${s.fileIds[i]}`} className="font-medium text-primary hover:underline">
                          {text}
                        </Link>
                      ) : (
                        text
                      )}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
