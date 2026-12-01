import type * as React from 'react'
import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'

/** A panel on the right side of the screen (the whole width on a phone): a title, a body that scrolls, and buttons that stay in view. */
export function SideDrawer({ title, subtitle, onClose, footer, wide, children }: { title: string; subtitle?: React.ReactNode; onClose: () => void; footer?: React.ReactNode; wide?: boolean; children: React.ReactNode }) {
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/20 data-open:animate-in data-open:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Opening doesn't jump into a field (on a phone that pops the keyboard).
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            ;(e.currentTarget as HTMLElement).focus()
          }}
          className={cn('fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l bg-background text-sm shadow-xl outline-none data-open:animate-in data-open:slide-in-from-right-8', wide ? 'sm:max-w-2xl' : 'sm:max-w-lg')}
        >
          <div className="flex items-start gap-3 border-b px-4 py-3">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate text-base font-semibold">{title}</DialogPrimitive.Title>
              {subtitle && <div className="text-xs text-muted-foreground">{subtitle}</div>}
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close">
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">{children}</div>
          {footer && <div className="flex flex-wrap gap-2 border-t bg-muted/40 px-4 py-3">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
