// Copy-only messages (LOS cleanup, Connor 2026-12-10): MPS-HQ sends nothing.
// Wherever a message used to go out through GoHighLevel, the screen shows it
// with a Copy button, and Connor pastes it into his CRM himself.
import { CopyIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

/** Copies the words and says so (or says it couldn't). */
export async function copyText(text: string, what = 'Message'): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
    return true
  } catch {
    toast.error("Couldn't copy. Select the words and copy them by hand.")
    return false
  }
}

/** The whole message as one block to paste: the subject line first when there is one. */
export const messageToCopy = (body: string, subject?: string | null) => (subject?.trim() ? `${subject.trim()}\n\n${body.trim()}` : body.trim())

export function CopyButton({ text, label = 'Copy', what, size = 'sm', variant = 'outline', onCopied, disabled }: { text: string; label?: string; what?: string; size?: 'xs' | 'sm' | 'default'; variant?: 'outline' | 'default' | 'ghost'; onCopied?: () => void; disabled?: boolean }) {
  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      disabled={disabled || !text.trim()}
      onClick={() => void copyText(text, what).then((ok) => ok && onCopied?.())}
    >
      <CopyIcon />
      {label}
    </Button>
  )
}
