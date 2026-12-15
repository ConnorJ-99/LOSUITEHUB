import { Link } from 'react-router'
import { cn } from 'cn'
import { cellText } from '@/lib/reports/cellText'
import type { CellKind, ReportSection } from '@/lib/reports/pipelineReport'

/** One section as a table; a borrower's name opens their file. */
export function SectionTable({ section: s, totalRow }: { section: ReportSection; totalRow?: boolean }) {
  if (!s.rows.length) return <p className="py-2 text-sm text-muted-foreground">{s.empty}</p>
  const align = (kind: CellKind) => (kind === 'text' || kind === 'date' ? 'text-left' : 'text-right tabular-nums')
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-[11px] tracking-wide text-muted-foreground uppercase">
            {s.columns.map((c) => (
              <th key={c.label} className={cn('px-2 py-1.5 font-semibold whitespace-nowrap', align(c.kind))}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {s.rows.map((row, i) => {
            const last = totalRow && i === s.rows.length - 1
            return (
              <tr key={i} className={last ? 'border-t-2 border-border font-semibold' : 'transition-colors hover:bg-accent/40'}>
                {row.map((cell, j) => {
                  const c = s.columns[j]
                  const text = last && cell === null ? '' : cellText(cell, c.kind)
                  return (
                    <td key={c.label} className={cn('px-2 py-1.5', align(c.kind), c.kind !== 'text' && 'whitespace-nowrap')}>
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
