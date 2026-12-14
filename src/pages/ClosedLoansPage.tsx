import { useState } from 'react'
import { FileUpIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/shared'
import { ClosedLoansTab } from '@/components/closed/ClosedLoansTab'
import { ImportClientsDialog } from '@/components/closed/ImportClientsDialog'
import { useAuth } from '@/lib/auth/context'

/** Closed loans (Connor, 2026-12-13; was a Contacts tab), with the closed-client CSV import. */
export function ClosedLoansPage() {
  const { state } = useAuth()
  const [importing, setImporting] = useState(false)
  const canImport = state.status === 'signedIn' && (state.user.role === 'owner' || state.user.role === 'admin' || state.user.role === 'loan_officer')
  return (
    <>
      <PageHeader
        title="Closed loans"
        action={
          canImport ? (
            <Button variant="outline" onClick={() => setImporting(true)}>
              <FileUpIcon />
              Import CSV
            </Button>
          ) : undefined
        }
      />
      <ClosedLoansTab />
      {importing && <ImportClientsDialog open onOpenChange={setImporting} />}
    </>
  )
}
