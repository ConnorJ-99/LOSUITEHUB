import { Link, useSearchParams } from 'react-router'
import { cn } from 'cn'
import { useAuth } from '@/lib/auth/context'
import { BusinessMetricsPage } from '@/pages/BusinessMetricsPage'
import { ClosedRegisterPage } from '@/pages/ClosedRegisterPage'

/**
 * Reports (Connor, 2026-12-13): production (owners and admins) and the closed
 * loan register, which have their own data rules. The Pipeline and Audit
 * reports join them in later steps.
 */
export function ReportsPage() {
  const { state } = useAuth()
  const [params] = useSearchParams()
  const manager = state.status === 'signedIn' && (state.user.role === 'owner' || state.user.role === 'admin')
  const tabs = [...(manager ? [{ id: 'production', label: 'Production' }] : []), { id: 'register', label: 'Closed loan register' }]
  const tab = tabs.find((t) => t.id === params.get('tab'))?.id ?? tabs[0].id
  return (
    <>
      <nav aria-label="Reports" className="mb-4 flex gap-1 border-b">
        {tabs.map((t) => (
          <Link
            key={t.id}
            to={`/reports?tab=${t.id}`}
            replace
            aria-current={tab === t.id ? 'page' : undefined}
            className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === t.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'production' ? <BusinessMetricsPage /> : <ClosedRegisterPage />}
    </>
  )
}
