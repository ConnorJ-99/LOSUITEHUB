import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { DownloadIcon, FileTextIcon, TriangleAlertIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Card, DateInput, EmptyState, Select } from '@/components/shared'
import { SectionTable } from '@/components/reports/SectionTable'
import { useLenders } from '@/lib/api/lenders'
import { useMetricsFiles } from '@/lib/api/metrics'
import { useRegisterLoans } from '@/lib/api/register'
import { useOrganization } from '@/lib/api/settings'
import { useAuth } from '@/lib/auth/context'
import { registerRow } from '@/lib/closed/register'
import { formatIsoDate, todayIso } from '@/lib/dates'
import { downloadBlob, downloadText } from '@/lib/download'
import { formatCurrency } from '@/lib/format'
import { toCsv } from '@/lib/import/csv'
import { businessMetrics, metricSections, metricYears, PERIODS, periodRange, type BusinessMetrics, type MetricsFilters, type PeriodId } from '@/lib/metrics/business'
import { cellText } from '@/lib/reports/cellText'
import { reportCsv, type ReportSection } from '@/lib/reports/pipelineReport'

const ALL = 'all'
const money = (v: number | null) => (v == null ? '—' : formatCurrency(v))
const pct = (v: number | null) => (v == null ? '—' : `${v}%`)

const TILES: { label: string; help: string; value: (m: BusinessMetrics) => string; sub: (m: BusinessMetrics) => string }[] = [
  { label: 'Closed loans', help: 'Counted on the funding date, else the closing date', value: (m) => String(m.closedLoans), sub: () => 'By funding date' },
  { label: 'Volume', help: 'Total loan amount of the closed loans', value: (m) => money(m.fundedVolume), sub: (m) => `${money(m.averageLoan)} average` },
  {
    label: 'Pull-through',
    help: 'Of the loans that ended in these dates, the share that closed. A loan counts once it has an application or reaches Under contract; it ends when it closes, or is marked Lost or moved to Nurture.',
    value: (m) => pct(m.pullThroughPct),
    sub: (m) => (m.endedLoans ? `${m.pulledThrough} of ${m.endedLoans} loans closed` : 'No loans ended'),
  },
  {
    label: 'Days to close',
    help: 'Average days from the application to funding (else closing). With no application date recorded, it starts the day the file reached Under contract or Application.',
    value: (m) => (m.averageDaysToClose == null ? '—' : String(m.averageDaysToClose)),
    sub: (m) => (m.daysToCloseLoans ? `Average of ${m.daysToCloseLoans} loan${m.daysToCloseLoans === 1 ? '' : 's'}` : 'No loans with both dates'),
  },
  { label: 'New leads', help: 'People with a new file in these dates. Old loans entered already closed are left out.', value: (m) => String(m.newLeads), sub: (m) => (m.newLeads ? `${pct(m.conversionPct)} closed so far` : 'None') },
  { label: 'Active clients', help: 'Borrowers on a file from Pre-Qualified through Clear to Close', value: (m) => String(m.activeClients), sub: () => 'Today, not by dates' },
  { label: 'Gross revenue', help: 'Company compensation on the closed loans, before splits', value: (m) => money(m.grossRevenue), sub: (m) => (m.missingRevenue ? `${m.missingRevenue} with none entered` : 'Before splits') },
  { label: 'Company revenue', help: 'Gross revenue less loan officer comp. Other costs are not tracked.', value: (m) => money(m.companyRevenue), sub: (m) => `After ${money(m.loComp)} LO comp` },
]

/**
 * Reports → Production (owners and admins; pull-through, days to close and
 * years added by Connor 2026-12-14): closed loans, volume, pull-through, days
 * to close, leads and revenue for a date range, by loan officer, month and
 * year, as a CSV or PDF. Read only; the money is the Closed loan register's.
 */
export function BusinessMetricsPage() {
  const { state } = useAuth()
  const role = state.status === 'signedIn' ? state.user.role : null
  const allowed = role === 'owner' || role === 'admin'
  const today = todayIso()
  const [period, setPeriod] = useState<PeriodId>('ytd')
  const [f, setF] = useState<MetricsFilters>({ ...periodRange('ytd', today), loId: null, leadSource: null })
  const [tab, setTab] = useState('lo')
  const [monthsOf, setMonthsOf] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const org = useOrganization()
  const lenders = useLenders()
  const closedLoans = useRegisterLoans(lenders.data?.map((l) => ({ id: l.id, name: l.name })))
  const files = useMetricsFiles()

  const closed = useMemo(() => (closedLoans.data ?? []).map((l) => registerRow(l, [])), [closedLoans.data])
  const list = useMemo(() => files.data?.files ?? [], [files.data])
  const names = useMemo(() => {
    const m = new Map(files.data?.names ?? [])
    for (const r of closed) if (r.loId && r.loName) m.set(r.loId, r.loName)
    return m
  }, [files.data, closed])
  const m = useMemo(() => businessMetrics(list, closed, f), [list, closed, f])
  const sections = useMemo(() => metricSections(list, closed, f, names, today, monthsOf), [list, closed, f, names, today, monthsOf])
  const years = useMemo(() => metricYears(list, closed), [list, closed])
  const shown = sections.find((s) => s.id === tab) ?? sections[0]

  if (!allowed) return <EmptyState title="Owners and admins only" description="Production metrics are for owners and admins." />
  const error = files.error ?? closedLoans.error ?? lenders.error
  const loading = !error && (!files.isSuccess || !closedLoans.isSuccess)
  const problem = f.from > f.to ? 'The "from" is after the "to".' : null
  const ready = !loading && !error && !problem

  const pick = (id: PeriodId) => {
    setPeriod(id)
    if (id !== 'custom') setF({ ...f, ...periodRange(id, today) })
  }
  const setDate = (patch: Partial<MetricsFilters>) => (setPeriod('custom'), setF({ ...f, ...patch }))

  const dates = `${formatIsoDate(f.from)} to ${formatIsoDate(f.to)}`
  const loName = f.loId ? (names.get(f.loId) ?? 'Unknown') : role === 'admin' ? 'Everyone' : 'Every file you can see'
  const source = f.leadSource === 'company' ? 'Company-generated' : f.leadSource === 'self' ? 'Self-generated' : 'All lead sources'
  const fileName = `production-${f.from}-to-${f.to}`
  const summary: ReportSection = {
    id: 'summary',
    title: 'Summary',
    note: dates,
    columns: [{ label: 'Measure', kind: 'text', width: 1 }, { label: 'Figure', kind: 'text', width: 1 }, { label: 'Detail', kind: 'text', width: 1.5 }],
    rows: TILES.map((t) => [t.label, t.value(m), t.sub(m)]),
    empty: '',
  }

  const exportCsv = () => downloadText(`${fileName}.csv`, toCsv(reportCsv([summary, ...sections], [['Production report', dates], ['Loan officer', loName], ['Lead source', source], ['Made on', today]])), 'text/csv')

  const exportPdf = async () => {
    setBusy(true)
    try {
      const { reportPdf } = await import('@/components/pdf/render')
      const company = [org.data?.name ?? 'MPS Mortgage LLC', org.data?.nmls ? `NMLS #${org.data.nmls}` : null].filter(Boolean).join(' · ')
      const blob = await reportPdf({
        title: 'Production report',
        company,
        meta: [dates, `Loan officer: ${loName}`, source, `Made ${formatIsoDate(today)}`],
        sections: [summary, ...sections].map((s) => ({ ...s, totalRow: false, rows: s.rows.map((r) => r.map((c, i) => cellText(c, s.columns[i].kind))) })),
      })
      downloadBlob(`${fileName}.pdf`, blob)
    } catch (e) {
      toast.error(`The PDF couldn't be made: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="dense flex flex-wrap items-end gap-2">
        <div className="w-36">
          <Select label="Period" value={period} options={PERIODS.map((p) => ({ value: p.id, label: p.label }))} onChange={(v) => pick(v as PeriodId)} />
        </div>
        <div className="w-36">
          <DateInput label="From" value={f.from} onChange={(from) => from && setDate({ from })} error={problem ?? undefined} />
        </div>
        <div className="w-36">
          <DateInput label="To" value={f.to} onChange={(to) => to && setDate({ to })} />
        </div>
        <div className="w-44">
          <Select label="Loan officer" value={f.loId ?? ALL} options={[{ value: ALL, label: 'Everyone' }, ...[...names.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))]} onChange={(v) => setF({ ...f, loId: v === ALL ? null : v })} />
        </div>
        <div className="w-40">
          <Select label="Lead source" value={f.leadSource ?? ALL} options={[{ value: ALL, label: 'All' }, { value: 'company', label: 'Company-generated' }, { value: 'self', label: 'Self-generated' }]} onChange={(v) => setF({ ...f, leadSource: v === ALL ? null : (v as 'company' | 'self') })} />
        </div>
        <div className="ml-auto flex items-center gap-2">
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

      {error ? (
        <EmptyState title="The metrics could not load" description={error.message} />
      ) : loading ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
      ) : problem ? (
        <EmptyState title="Check the dates" description={problem} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-8">
            {TILES.map((t) => (
              <div key={t.label} className="rounded-lg border bg-card px-3 py-2" title={t.help}>
                <p className="text-xs text-muted-foreground">{t.label}</p>
                <p className="text-lg leading-tight font-bold tabular-nums">{t.value(m)}</p>
                <p className="text-[11px] text-muted-foreground">{t.sub(m)}</p>
              </div>
            ))}
          </div>

          {(m.missingRevenue > 0 || role !== 'admin') && (
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {m.missingRevenue > 0 && (
                <span className="inline-flex items-center gap-1.5 text-amber-700">
                  <TriangleAlertIcon className="size-3.5 shrink-0" />
                  <span>
                    {m.missingRevenue} closed loan{m.missingRevenue === 1 ? ' has' : 's have'} no revenue entered, so the revenue figures are low.{' '}
                    <Link to="/reports?tab=register" className="font-medium underline">
                      Open the register
                    </Link>
                  </span>
                </span>
              )}
              {role !== 'admin' && <span>Only the files your login can see. The Admin login sees the whole company.</span>}
            </p>
          )}

          <Card>
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="inline-flex flex-wrap rounded-lg bg-muted p-0.5" role="tablist" aria-label="Production tables">
                {sections.map((s) => (
                  <button key={s.id} type="button" role="tab" aria-selected={s.id === shown.id} onClick={() => setTab(s.id)} className={cn('rounded-md px-3 py-1 text-sm', s.id === shown.id ? 'bg-card font-semibold text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                    {s.title}
                  </button>
                ))}
              </div>
              {shown.id === 'month' && (
                <div className="dense w-36">
                  <Select label="Months of" hideLabel value={monthsOf === null ? ALL : String(monthsOf)} options={[{ value: ALL, label: 'Last 12 months' }, ...years.map((y) => ({ value: String(y), label: String(y) }))]} onChange={(v) => setMonthsOf(v === ALL ? null : Number(v))} />
                </div>
              )}
              <p className="text-xs text-muted-foreground">{shown.note}</p>
            </div>
            <SectionTable section={shown} />
          </Card>
        </>
      )}
    </div>
  )
}
