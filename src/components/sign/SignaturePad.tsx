// Draw or type a signature (or initials); comes back as a small PNG with the
// empty edges cut off.
import { useEffect, useRef, useState } from 'react'

const SCRIPT = '"Segoe Script", "Snell Roundhand", "Brush Script MT", "Dancing Script", cursive'

/** The ink only, as a PNG data URL; null when there's none. */
function cropped(c: HTMLCanvasElement): string | null {
  const { width: w, height: h } = c
  const px = c.getContext('2d')!.getImageData(0, 0, w, h).data
  let [x1, y1, x2, y2] = [w, h, -1, -1]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (px[(y * w + x) * 4 + 3] > 20) {
        x1 = Math.min(x1, x)
        x2 = Math.max(x2, x)
        y1 = Math.min(y1, y)
        y2 = Math.max(y2, y)
      }
  // A dot isn't a signature.
  if (x2 - x1 < 12 && y2 - y1 < 12) return null
  const out = document.createElement('canvas')
  out.width = x2 - x1 + 9
  out.height = y2 - y1 + 9
  out.getContext('2d')!.drawImage(c, x1 - 4, y1 - 4, out.width, out.height, 0, 0, out.width, out.height)
  return out.toDataURL('image/png')
}

function typed(text: string): string | null {
  if (!text.trim()) return null
  const c = document.createElement('canvas')
  c.width = 900
  c.height = 200
  const g = c.getContext('2d')!
  let size = 96
  do {
    g.font = `${size}px ${SCRIPT}`
    size -= 4
  } while (g.measureText(text).width > 840 && size > 20)
  g.fillStyle = '#0c1d36'
  g.textBaseline = 'middle'
  g.fillText(text, 20, 100)
  return cropped(c)
}

export function SignaturePad({ label, suggested, onChange }: { label: string; suggested: string; onChange: (v: { png: string; how: 'drawn' | 'typed' } | null) => void }) {
  const [how, setHow] = useState<'drawn' | 'typed'>('drawn')
  const [text, setText] = useState(suggested)
  const pad = useRef<HTMLCanvasElement>(null)
  const last = useRef<{ x: number; y: number } | null>(null)
  const give = (h: 'drawn' | 'typed', t = text) => {
    const png = h === 'typed' ? typed(t) : pad.current ? cropped(pad.current) : null
    onChange(png ? { png, how: h } : null)
  }
  const pick = (h: 'drawn' | 'typed') => {
    setHow(h)
    // Drawing starts empty each time.
    if (h === 'typed') give('typed')
    else onChange(null)
  }
  useEffect(() => {
    const g = pad.current?.getContext('2d')
    if (!g) return
    g.lineWidth = 4.5
    g.lineCap = 'round'
    g.lineJoin = 'round'
    g.strokeStyle = '#0c1d36'
  }, [how])
  const at = (e: React.PointerEvent) => {
    const r = pad.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * pad.current!.width, y: ((e.clientY - r.top) / r.height) * pad.current!.height }
  }
  const tab = (h: 'drawn' | 'typed', words: string) => (
    <button type="button" aria-pressed={how === h} onClick={() => pick(h)} className={`h-9 flex-1 rounded-lg border text-sm font-medium ${how === h ? 'border-primary bg-primary text-white' : 'bg-white'}`}>
      {words}
    </button>
  )
  return (
    <div>
      <p className="text-sm font-semibold">{label}</p>
      <div className="mt-1.5 flex gap-2">
        {tab('drawn', 'Draw')}
        {tab('typed', 'Type')}
      </div>
      {how === 'drawn' ? (
        <>
          <canvas
            ref={pad}
            width={900}
            height={270}
            role="img"
            aria-label={`${label}: draw here, or choose Type`}
            className="mt-2 aspect-[10/3] w-full touch-none rounded-lg border-2 border-dashed bg-white"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              last.current = at(e)
            }}
            onPointerMove={(e) => {
              if (!last.current) return
              const p = at(e)
              const g = pad.current!.getContext('2d')!
              g.beginPath()
              g.moveTo(last.current.x, last.current.y)
              g.lineTo(p.x, p.y)
              g.stroke()
              last.current = p
            }}
            onPointerUp={() => {
              last.current = null
              give('drawn')
            }}
            onPointerCancel={() => {
              last.current = null
              give('drawn')
            }}
          />
          <button
            type="button"
            className="mt-1 text-sm font-medium text-primary"
            onClick={() => {
              pad.current!.getContext('2d')!.clearRect(0, 0, 900, 270)
              onChange(null)
            }}
          >
            Clear
          </button>
        </>
      ) : (
        <>
          <input
            aria-label={label}
            value={text}
            maxLength={80}
            onChange={(e) => {
              setText(e.target.value)
              give('typed', e.target.value)
            }}
            className="mt-2 h-11 w-full rounded-lg border border-input bg-white px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20"
          />
          <p className="mt-2 truncate rounded-lg border-2 border-dashed bg-white px-4 py-3 text-3xl text-navy" style={{ fontFamily: SCRIPT }} aria-hidden>
            {text || ' '}
          </p>
        </>
      )}
    </div>
  )
}
