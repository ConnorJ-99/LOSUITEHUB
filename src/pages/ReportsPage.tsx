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
      <nav aria-label="Reports" className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="page-title">Reports</h1>
        <div className="seg">
          {tabs.map((t) => (
            <Link
              key={t.id}
              to={`/reports?tab=${t.id}`}
              replace
              aria-current={tab === t.id ? 'page' : undefined}
              className={cn('seg-item', tab === t.id && 'seg-on')}
            >
              {t.label}
            </Link>
          ))}
        </div>
      </nav>
      {tab === 'pipeline' ? <PipelineReportPage /> : tab === 'production' ? <BusinessMetricsPage /> : tab === 'audit' ? <AuditReportPage /> : <ClosedRegisterPage />}
    </>
  )
}
