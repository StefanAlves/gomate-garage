import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'

// A canvas to sign or initial on, with a finger, stylus or mouse (pointer
// events). Draws at the screen's pixel density and exports a PNG.

export interface SignaturePadHandle {
  /** A PNG data URL, or null while nothing has been drawn. */
  toPng(): string | null
  clear(): void
}

export const SignaturePad = forwardRef<SignaturePadHandle, {
  label: string
  height?: number
  onChange?: (signed: boolean) => void
}>(function SignaturePad({ label, height = 160, onChange }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const [signed, setSigned] = useState(false)

  // Size the backing store to the element's CSS size × pixel ratio, so strokes are crisp.
  useEffect(() => {
    const c = canvas.current!
    const ratio = window.devicePixelRatio || 1
    const { width } = c.getBoundingClientRect()
    c.width = Math.round(width * ratio)
    c.height = Math.round(height * ratio)
    const ctx = c.getContext('2d')!
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#111'
  }, [height])

  const mark = (value: boolean) => {
    setSigned(value)
    onChange?.(value)
  }

  useImperativeHandle(ref, () => ({
    toPng: () => (signed ? canvas.current!.toDataURL('image/png') : null),
    clear: () => {
      const c = canvas.current!
      c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
      mark(false)
    },
  }))

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top] as const
  }

  return (
    <div className="signature-pad">
      <div className="row between">
        <span className="strong small">{label}</span>
        <button type="button" className="ghost small" disabled={!signed}
          onClick={() => {
            const c = canvas.current!
            c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
            mark(false)
          }}>
          Clear
        </button>
      </div>
      <canvas
        ref={canvas}
        style={{ height }}
        aria-label={label}
        role="img"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drawing.current = true
          const ctx = e.currentTarget.getContext('2d')!
          const [x, y] = point(e)
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(x + 0.1, y + 0.1) // a tap leaves a dot
          ctx.stroke()
          if (!signed) mark(true)
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return
          const ctx = e.currentTarget.getContext('2d')!
          const [x, y] = point(e)
          ctx.lineTo(x, y)
          ctx.stroke()
        }}
        onPointerUp={() => (drawing.current = false)}
        onPointerCancel={() => (drawing.current = false)}
      />
    </div>
  )
})
