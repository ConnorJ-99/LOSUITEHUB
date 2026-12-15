import { Link, useSearchParams } from 'react-router'
import { cn } from 'cn'
import { useAuth } from '@/lib/auth/context'
import { AuditReportPage } from '@/pages/AuditReportPage'
import { BusinessMetricsPage } from '@/pages/BusinessMetricsPage'
import { ClosedRegisterPage } from '@/pages/ClosedRegisterPage'
import { PipelineReportPage } from '@/pages/PipelineReportPage'

/**
 * Reports (Connor, 2026-12-13): the pipeline report, production (owners and
 * admins), the closed loan register and the audit report. They show what the
 * login can see.
 */
export function ReportsPage() {
  const { state } = useAuth()
  const [params] = useSearchParams()
  const manager = state.status === 'signedIn' && (state.user.role === 'owner' || state.user.role === 'admin')
  const tabs = [{ id: 'pipeline', label: 'Pipeline' }, ...(manager ? [{ id: 'production', label: 'Production' }] : []), { id: 'register', label: 'Closed loan register' }, { id: 'audit', label: 'Audit' }]
  const tab = tabs.find((t) => t.id === params.get('tab'))?.id ?? tabs[0].id
  return (
    <>
      <nav aria-label="Reports" className="mb-3 flex items-end gap-1 border-b">
        <h1 className="page-title mr-4 pb-2">Reports</h1>
        {tabs.map((t) => (
          <Link
            key={t.id}
            to={`/reports?tab=${t.id}`}
            replace
            aria-current={tab === t.id ? 'page' : undefined}
            className={cn('-mb-px border-b-2 px-3 py-2 text-[13.5px] font-medium transition-colors', tab === t.id ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground')}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'pipeline' ? <PipelineReportPage /> : tab === 'production' ? <BusinessMetricsPage /> : tab === 'audit' ? <AuditReportPage /> : <ClosedRegisterPage />}
    </>
  )
}
