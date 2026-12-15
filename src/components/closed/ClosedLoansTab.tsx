import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { CalendarHeartIcon, ChartColumnIcon, DownloadIcon, LandmarkIcon, SlidersHorizontalIcon, TableIcon, TriangleAlertIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Card, CurrencyInput, DateInput, EmptyState, NumberInput, PercentInput, SearchInput, Select, ToggleChip, ToggleChipGroup } from '@/components/shared'
import { MORTGAGE_TYPE_OPTIONS, OCCUPANCY_OPTIONS, TERM_OPTIONS } from '@/components/profile/options'
import { useClosedLoans, type ClosedLoan } from '@/lib/api/closed'
import { formatIsoDate, todayIso } from '@/lib/dates'
import { downloadText } from '@/lib/download'
import { formatCompactCurrency, formatCurrency, formatPercent } from '@/lib/format'
import { CREDIT_BANDS, NO_FILTERS, activeCount, matchesFilters, rangeProblem, type ClosedFilters, type Range } from '@/lib/closed/filters'
import { keyDates, type KeyDate } from '@/lib/closed/keyDates'
import { inPeriod, NOT_RECORDED, production, productionDate, productionYears, type ProductionGroup } from '@/lib/closed/production'
import { toCsv } from '@/lib/import/csv'
import { fullName } from '@/lib/pipeline/helpers'
import { PURPOSES, purposeLabel } from '@/lib/pipeline/stages'

const ALL = 'all'
const typeLabel = (v: string) => MORTGAGE_TYPE_OPTIONS.find((o) => o.value === v)?.label ?? v
const labels = { loanType: typeLabel, purpose: (v: string) => purposeLabel(v as ClosedLoan['purpose']) }
const borrowerName = (l: ClosedLoan) => (l.borrower ? fullName(l.borrower) : 'No borrower')
const homeLine = (l: ClosedLoan) => (l.home ? [l.home.addressLine, l.home.city].filter(Boolean).join(', ') : null)

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
type Order = 'newest' | 'rate'

/**
 * Every closed loan as one list (Connor, 2026-12-14): dates, amount, program,
 * lender, note rate and loan officer, by month, year and loan officer.
 * "Highest rate first" is for finding refinances. The breakdowns and key
 * dates are behind a button.
 */
export function ClosedLoansTab() {
  const closed = useClosedLoans()
  const navigate = useNavigate()
  const [year, setYear] = useState<number | null>(null)
  const [month, setMonth] = useState<number | null>(null)
  const [order, setOrder] = useState<Order>('newest')
  const [showBreakdown, setShowBreakdown] = useState(false)
  const [search, setSearch] = useState('')
  const [lo, setLo] = useState(ALL)
  const [loanType, setLoanType] = useState(ALL)
  const [lender, setLender] = useState(ALL)
  const [filters, setFilters] = useState<ClosedFilters>(NO_FILTERS)
  const [showMore, setShowMore] = useState(false)
  const moreCount = activeCount(filters)
  const today = todayIso()

  const loans = useMemo(() => closed.data ?? [], [closed.data])
  const years = productionYears(loans)
  const options = (values: (string | null)[]) => [{ value: ALL, label: 'All' }, ...[...new Set(values.map((v) => v ?? NOT_RECORDED))].sort().map((v) => ({ value: v, label: v }))]

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return loans.filter((l) => {
      if (!inPeriod(l, year, month)) return false
      if (lo !== ALL && (l.lo?.name ?? NOT_RECORDED) !== lo) return false
      if (loanType !== ALL && (l.loanType ? typeLabel(l.loanType) : NOT_RECORDED) !== loanType) return false
      if (lender !== ALL && (l.lender ?? NOT_RECORDED) !== lender) return false
      if (!matchesFilters(l, filters)) return false
      if (!q) return true
      const people = [l.borrower, ...l.coBorrowers].filter(Boolean)
      return [...people.flatMap((p) => [fullName(p!), p!.email ?? '', (p!.phone ?? '').replace(/\D/g, '')]), homeLine(l) ?? '', l.lender ?? '', l.program ?? ''].some((v) => v.toLowerCase().includes(q))
    })
  }, [loans, year, month, lo, loanType, lender, search, filters])

  const stats = production(
    shown.map((l) => ({ fundingDate: l.fundingDate, closingDate: l.closingDate, stageChangedAt: l.stageChangedAt, loanAmount: l.loanAmount, lender: l.lender, loName: l.lo?.name ?? null, loanType: l.loanType, purpose: l.purpose })),
    labels,
  )
  const rows = useMemo(
    () => [...shown].sort((a, b) => (order === 'rate' ? (b.rate ?? -1) - (a.rate ?? -1) : 0) || (productionDate(b) ?? '').localeCompare(productionDate(a) ?? '')),
    [shown, order],
  )
  const noRate = shown.filter((l) => l.rate === null).length
  const upcoming = useMemo(
    () =>
      shown
        .flatMap((l) =>
          keyDates(
            { closingDate: l.closingDate, firstPaymentDate: l.firstPaymentDate, birthday: l.borrower?.birthday ?? null, insuranceRenewalDate: l.home?.insuranceRenewalDate ?? null, homesteadFiled: l.home?.homesteadFiled ?? null, occupancy: l.occupancy },
            today,
            30,
          ).map((d) => ({ ...d, loan: l })),
        )
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 12),
    [shown, today],
  )

  const exportCsv = () =>
    downloadText(
      `closed-loans${year ? `-${year}` : ''}${month ? `-${String(month).padStart(2, '0')}` : ''}.csv`,
      toCsv([
        ['closing_date', 'funding_date', 'first_name', 'last_name', 'email', 'phone', 'co_borrowers', 'lo', 'lender', 'program', 'loan_type', 'loan_purpose', 'loan_amount', 'purchase_price', 'rate', 'credit_score', 'term_years', 'monthly_payment', 'property_address', 'property_city', 'property_state', 'property_zip', 'insurance_carrier', 'insurance_renewal_date', 'homestead_filed'],
        ...rows.map((l) => [
          l.closingDate, l.fundingDate, l.borrower?.firstName, l.borrower?.lastName, l.borrower?.email, l.borrower?.phone, l.coBorrowers.map((c) => fullName(c)).join('; '),
          l.lo?.name, l.lender, l.program, l.loanType ? typeLabel(l.loanType) : '', purposeLabel(l.purpose), l.loanAmount, l.purchasePrice, l.rate, l.creditScore,
          l.termMonths ? l.termMonths / 12 : '', l.monthlyPayment, l.home?.addressLine, l.home?.city, l.home?.state, l.home?.zip,
          l.home?.insuranceCarrier, l.home?.insuranceRenewalDate, l.home?.homesteadFiled == null ? '' : l.home.homesteadFiled ? 'Yes' : 'No',
        ]),
      ]),
      'text/csv',
    )

  if (closed.isLoading) return <p className="py-12 text-center text-sm text-muted-foreground">Loading…</p>
  if (closed.isError) return <Card><EmptyState icon={TriangleAlertIcon} title="Couldn't load closed loans" description={closed.error.message} /></Card>
  if (loans.length === 0) {
    return (
      <Card>
        <EmptyState icon={LandmarkIcon} title="No closed loans yet" description="Files you move to Closed, and closed clients you import, show here with your production by year." />
      </Card>
    )
  }

  return (
    <div className="space-y-3">
      <div className="dense flex flex-wrap items-end gap-2">
        <SearchInput value={search} onChange={setSearch} placeholder="Name, phone, email, address, lender or program" className="w-full sm:w-72" />
        <div className="w-28"><Select label="Year" value={year === null ? ALL : String(year)} onChange={(v) => setYear(v === ALL ? null : Number(v))} options={[{ value: ALL, label: 'All' }, ...years.map((y) => ({ value: String(y), label: String(y) }))]} /></div>
        <div className="w-32"><Select label="Month" value={month === null ? ALL : String(month)} onChange={(v) => setMonth(v === ALL ? null : Number(v))} options={[{ value: ALL, label: 'All' }, ...MONTHS.map((label, m) => ({ value: String(m + 1), label }))]} /></div>
        <div className="w-44"><Select label="Loan officer" value={lo} onChange={setLo} options={options(loans.map((l) => l.lo?.name ?? null))} /></div>
        <div className="w-36"><Select label="Loan type" value={loanType} onChange={setLoanType} options={options(loans.map((l) => (l.loanType ? typeLabel(l.loanType) : null)))} /></div>
        <div className="w-44"><Select label="Lender" value={lender} onChange={setLender} options={options(loans.map((l) => l.lender))} /></div>
        <div className="w-44"><Select label="Order" value={order} onChange={(v) => setOrder(v as Order)} options={[{ value: 'newest', label: 'Newest first' }, { value: 'rate', label: 'Highest rate first' }]} /></div>
        <Button variant={moreCount ? 'default' : 'outline'} onClick={() => setShowMore((v) => !v)} aria-expanded={showMore}>
          <SlidersHorizontalIcon />
          More filters{moreCount ? ` (${moreCount})` : ''}
        </Button>
        <Button variant="outline" onClick={() => setShowBreakdown((v) => !v)} aria-expanded={showBreakdown}>
          <ChartColumnIcon />
          Breakdown
        </Button>
        <Button variant="outline" className="ml-auto" onClick={() => navigate('/reports?tab=register')} title="Production, revenue and comp by funding date">
          <TableIcon />
          Register
        </Button>
        <Button variant="outline" onClick={exportCsv} disabled={shown.length === 0}>
          <DownloadIcon />
          CSV
        </Button>
      </div>

      {showMore && <MoreFilters value={filters} onChange={setFilters} />}

      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>
          <strong className="text-foreground tabular-nums">{stats.count}</strong> {stats.count === loans.length ? 'closed loans' : `of ${loans.length} closed loans`}
        </span>
        <span>
          <strong className="text-foreground tabular-nums">{formatCurrency(stats.volume)}</strong> volume
        </span>
        <span>
          <strong className="text-foreground tabular-nums">{formatCurrency(stats.average)}</strong> average
        </span>
        {stats.missingAmount > 0 && <span className="text-amber-700">{stats.missingAmount} with no loan amount</span>}
        {noRate > 0 && <span className="text-amber-700">{noRate} with no note rate</span>}
        <span>Year and month go by the funding date, else the closing date.</span>
        {moreCount > 0 && (
          <button type="button" className="text-primary hover:underline" onClick={() => setFilters(NO_FILTERS)}>
            Clear more filters
          </button>
        )}
      </p>

      {showBreakdown && (
        <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-4">
          <Breakdown title="By lender" groups={stats.byLender} />
          <Breakdown title="By loan officer" groups={stats.byLo} />
          <Breakdown title="By loan type" groups={stats.byLoanType} />
          <Card title="Next 30 days" description="Key dates for these clients.">
            {upcoming.length === 0 && <p className="text-sm text-muted-foreground">Nothing coming up.</p>}
            <ul className="max-h-56 divide-y overflow-y-auto text-sm">
              {upcoming.map((d: KeyDate & { loan: ClosedLoan }) => (
                <li key={`${d.loan.id}-${d.sourceKey}`}>
                  <button type="button" className="flex w-full items-center gap-2 py-1.5 text-left hover:bg-muted/40" onClick={() => navigate(`/loans/${d.loan.id}`)}>
                    <CalendarHeartIcon className="size-4 shrink-0 text-primary" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{borrowerName(d.loan)}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {formatIsoDate(d.date)} · {d.label}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {shown.length === 0 ? (
        <Card><EmptyState title="No closed loans match" description="Try a different search or filter." /></Card>
      ) : (
        <Card contentClassName="px-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-[11px] tracking-wide text-muted-foreground uppercase">
                <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left [&>th]:font-semibold [&>th]:whitespace-nowrap">
                  <th>Closing</th>
                  <th className="hidden sm:table-cell">Funding</th>
                  <th>Client</th>
                  <th className="text-right!">Note rate</th>
                  <th className="text-right!">Amount</th>
                  <th className="hidden md:table-cell">Program</th>
                  <th className="hidden md:table-cell">Lender</th>
                  <th className="hidden lg:table-cell">Loan officer</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((l) => (
                  <tr key={l.id} className="cursor-pointer transition-colors hover:bg-accent/40 [&>td]:px-3 [&>td]:py-1.5" onClick={() => navigate(`/loans/${l.id}`)}>
                    <td className="whitespace-nowrap tabular-nums">{l.closingDate ? formatIsoDate(l.closingDate) : '—'}</td>
                    <td className="hidden whitespace-nowrap tabular-nums sm:table-cell">{l.fundingDate ? formatIsoDate(l.fundingDate) : '—'}</td>
                    <td>
                      <Link to={`/loans/${l.id}`} className="font-medium hover:underline">
                        {borrowerName(l)}
                        {l.coBorrowers.length > 0 && <span className="font-normal text-muted-foreground"> & {l.coBorrowers.map((c) => c.firstName).join(', ')}</span>}
                      </Link>
                      <p className="text-xs text-muted-foreground lg:whitespace-nowrap">{homeLine(l) ?? 'No property'}</p>
                    </td>
                    <td className="text-right text-base font-semibold whitespace-nowrap tabular-nums">{l.rate === null ? <span className="text-xs font-normal text-amber-700">No rate</span> : formatPercent(l.rate, 3)}</td>
                    <td className="text-right tabular-nums">{formatCurrency(l.loanAmount)}</td>
                    <td className="hidden md:table-cell">
                      {l.program ?? '—'}
                      <p className="text-xs text-muted-foreground">{[l.loanType ? typeLabel(l.loanType) : null, purposeLabel(l.purpose), l.termMonths ? `${l.termMonths / 12} yr` : null].filter(Boolean).join(' · ')}</p>
                    </td>
                    <td className="hidden md:table-cell">{l.lender ?? '—'}</td>
                    <td className="hidden whitespace-nowrap lg:table-cell">{l.lo?.name ?? 'Unassigned'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}

/**
 * Search by the loan's details, any mix at once: credit score (the lowest
 * borrower's estimated score), rate, closing date, loan amount, purpose,
 * occupancy and term. Pure rules in src/lib/closed/filters.ts.
 */
function MoreFilters({ value: f, onChange }: { value: ClosedFilters; onChange: (f: ClosedFilters) => void }) {
  const set = (patch: Partial<ClosedFilters>) => onChange({ ...f, ...patch })
  const band = (r: Range) => CREDIT_BANDS.find((b) => b.range.min === r.min && b.range.max === r.max)?.label ?? null
  const dateProblem = f.closedFrom && f.closedTo && f.closedFrom > f.closedTo ? 'The "from" is after the "to".' : undefined
  return (
    <Card
      title="More filters"
      description="Use any of these together. A loan missing a detail you filter on (say, no credit score saved) is left out."
      action={
        <Button size="sm" variant="ghost" onClick={() => onChange(NO_FILTERS)}>
          Clear
        </Button>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-sm font-medium">
            Credit score <span className="font-normal text-muted-foreground">(lowest borrower's estimated score)</span>
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <ToggleChipGroup>
              {CREDIT_BANDS.map((b) => (
                <ToggleChip key={b.label} label={b.label} pressed={band(f.credit) === b.label} onChange={(on) => set({ credit: on ? b.range : NO_FILTERS.credit })} />
              ))}
            </ToggleChipGroup>
            <div className="flex gap-2">
              <div className="w-24"><NumberInput label="From" value={f.credit.min} onChange={(min) => set({ credit: { ...f.credit, min } })} maxDecimals={0} /></div>
              <div className="w-24"><NumberInput label="To" value={f.credit.max} onChange={(max) => set({ credit: { ...f.credit, max } })} maxDecimals={0} error={rangeProblem(f.credit) ?? undefined} /></div>
            </div>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex gap-2">
            <PercentInput label="Rate from" value={f.rate.min} onChange={(min) => set({ rate: { ...f.rate, min } })} />
            <PercentInput label="Rate to" value={f.rate.max} onChange={(max) => set({ rate: { ...f.rate, max } })} error={rangeProblem(f.rate) ?? undefined} />
          </div>
          <div className="flex gap-2">
            <DateInput label="Closed from" value={f.closedFrom} onChange={(closedFrom) => set({ closedFrom })} />
            <DateInput label="Closed to" value={f.closedTo} onChange={(closedTo) => set({ closedTo })} error={dateProblem} />
          </div>
          <div className="flex gap-2">
            <CurrencyInput label="Loan amount from" value={f.amount.min} onChange={(min) => set({ amount: { ...f.amount, min } })} />
            <CurrencyInput label="Loan amount to" value={f.amount.max} onChange={(max) => set({ amount: { ...f.amount, max } })} error={rangeProblem(f.amount) ?? undefined} />
          </div>
          <Select label="Purpose" value={f.purpose ?? ALL} onChange={(v) => set({ purpose: v === ALL ? null : v })} options={[{ value: ALL, label: 'Any' }, ...PURPOSES]} />
          <Select label="Occupancy" value={f.occupancy ?? ALL} onChange={(v) => set({ occupancy: v === ALL ? null : v })} options={[{ value: ALL, label: 'Any' }, ...OCCUPANCY_OPTIONS]} />
          <Select label="Term" value={f.termYears == null ? ALL : String(f.termYears * 12)} onChange={(v) => set({ termYears: v === ALL ? null : Number(v) / 12 })} options={[{ value: ALL, label: 'Any' }, ...TERM_OPTIONS]} />
        </div>
      </div>
    </Card>
  )
}

function Breakdown({ title, groups }: { title: string; groups: ProductionGroup[] }) {
  return (
    <Card title={title}>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">—</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {groups.slice(0, 8).map((g) => (
            <li key={g.label}>
              <div className="flex items-baseline justify-between gap-2">
                <span className={cn('truncate', g.label === NOT_RECORDED && 'text-muted-foreground')}>{g.label}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {g.count} · {formatCompactCurrency(g.volume)}
                </span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-muted">
                <div className="h-1.5 rounded-full bg-primary" style={{ width: `${Math.round(g.share * 100)}%` }} />
              </div>
            </li>
          ))}
          {groups.length > 8 && <li className="text-xs text-muted-foreground">and {groups.length - 8} more</li>}
        </ul>
      )}
    </Card>
  )
}
