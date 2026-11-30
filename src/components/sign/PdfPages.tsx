// Every page of a PDF, one under the other, with boxes on top (signing):
// placing them in MPS HQ and filling them on the public page. Boxes are
// fractions of the page as it's shown, so the same numbers work at any size.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Loader2Icon } from 'lucide-react'
import { openPdf } from '@/lib/documents/pdfText'

type Pdf = Awaited<ReturnType<typeof openPdf>>

export function PdfPages({ bytes, overlay, onLoaded, onPageClick }: { bytes: Uint8Array; overlay: (page: number) => ReactNode; onLoaded?: (pages: number) => void; onPageClick?: (page: number, x: number, y: number, size: { width: number; height: number }) => void }) {
  const [pdf, setPdf] = useState<Pdf | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let gone = false
    let opened: Pdf | null = null
    setPdf(null)
    setError(false)
    // A copy: the reader takes the bytes it's given.
    openPdf(bytes.slice().buffer as ArrayBuffer)
      .then((p) => {
        if (gone) return void p.destroy()
        opened = p
        setPdf(p)
        onLoaded?.(p.numPages)
      })
      .catch(() => !gone && setError(true))
    return () => {
      gone = true
      void opened?.destroy()
    }
    // One document at a time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bytes])
  if (error) return <p className="p-6 text-center text-sm text-destructive">This PDF could not be opened.</p>
  if (!pdf)
    return (
      <p className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" /> Opening the document…
      </p>
    )
  return (
    <div className="space-y-3">
      {Array.from({ length: pdf.numPages }, (_, i) => (
        <PdfPage key={i} pdf={pdf} n={i + 1} onClick={onPageClick}>
          {overlay(i + 1)}
        </PdfPage>
      ))}
    </div>
  )
}

function PdfPage({ pdf, n, children, onClick }: { pdf: Pdf; n: number; children: ReactNode; onClick?: (page: number, x: number, y: number, size: { width: number; height: number }) => void }) {
  const frame = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ratio, setRatio] = useState(11 / 8.5)
  useEffect(() => {
    let gone = false
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null
    void (async () => {
      const page = await pdf.getPage(n)
      if (gone || !frame.current || !canvas.current) return
      const base = page.getViewport({ scale: 1 })
      setRatio(base.height / base.width)
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const viewport = page.getViewport({ scale: (Math.max(frame.current.clientWidth, 600) / base.width) * dpr })
      canvas.current.width = Math.floor(viewport.width)
      canvas.current.height = Math.floor(viewport.height)
      task = page.render({ canvasContext: canvas.current.getContext('2d')!, viewport }) as unknown as { cancel: () => void; promise: Promise<unknown> }
      await task.promise.catch(() => null)
    })().catch(() => null)
    return () => {
      gone = true
      task?.cancel()
    }
  }, [pdf, n])
  return (
    <div
      ref={frame}
      data-page={n}
      className={`relative w-full bg-white shadow-sm ring-1 ring-border ${onClick ? 'cursor-crosshair' : ''}`}
      style={{ aspectRatio: `1 / ${ratio}` }}
      onClick={(e) => {
        if (!onClick || e.target !== canvas.current) return
        const r = frame.current!.getBoundingClientRect()
        onClick(n, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, { width: r.width, height: r.height })
      }}
    >
      <canvas ref={canvas} role="img" aria-label={`Page ${n}`} className="absolute inset-0 size-full" />
      {children}
    </div>
  )
}
