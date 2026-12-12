import { useCallback, useEffect, useRef, useState } from 'react'

export interface Pin {
  id: string
  frame: number
  label: string
  color: string
  /** major 显示标签，minor 只是一道刻度 */
  major: boolean
  draggable: boolean
  warn?: boolean
}

export interface Band { from: number; to: number; color: string; label?: string }

const LABEL_H = 24
const CURVE_H = 44
const STRIP_H = 64
const PAD = 8
const HEIGHT = LABEL_H + CURVE_H + STRIP_H + 16

/**
 * 三层时间轴：图钉标签 / 动作量曲线 / 缩略图胶片条。
 * 点击或拖动定位，滚轮逐帧（Shift 跳 5 帧），拖动图钉改帧。
 */
export function Timeline({ count, times, motion, previews, current, onScrub, pins, bands = [], onPinMove, zoom = 1 }: {
  count: number
  times: number[]
  motion?: number[]
  previews: ImageBitmap[]
  current: number
  onScrub: (frame: number) => void
  pins: Pin[]
  bands?: Band[]
  onPinMove?: (id: string, frame: number) => void
  zoom?: number
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(800)
  const drag = useRef<{ mode: 'scrub' } | { mode: 'pin'; id: string } | null>(null)
  const [hoverPin, setHoverPin] = useState<string | null>(null)
  const [dragFrame, setDragFrame] = useState<{ id: string; frame: number } | null>(null)

  useEffect(() => {
    const box = scroller.current!
    const observer = new ResizeObserver(() => setWidth(box.clientWidth))
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  const total = Math.max(width, width * zoom)
  const cell = (total - 2 * PAD) / count
  const xOf = useCallback((frame: number) => PAD + (frame + 0.5) * cell, [cell])
  const frameAt = useCallback((x: number) => Math.max(0, Math.min(count - 1, Math.floor((x - PAD) / cell))), [cell, count])

  // 拖动图钉时，图钉先跟手，松开再提交
  const shown = pins.map(pin => (dragFrame?.id === pin.id ? { ...pin, frame: dragFrame.frame } : pin))

  useEffect(() => {
    const element = canvas.current!
    const ratio = window.devicePixelRatio || 1
    element.width = Math.round(total * ratio)
    element.height = Math.round(HEIGHT * ratio)
    element.style.width = `${total}px`
    element.style.height = `${HEIGHT}px`
    const g = element.getContext('2d')!
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
    g.clearRect(0, 0, total, HEIGHT)
    g.fillStyle = '#1d1a26'
    g.fillRect(0, 0, total, HEIGHT)

    const curveTop = LABEL_H, stripTop = LABEL_H + CURVE_H
    for (const band of bands) {
      g.fillStyle = band.color
      g.fillRect(xOf(band.from) - cell / 2, curveTop, (band.to - band.from + 1) * cell, CURVE_H + STRIP_H)
      if (band.label) {
        g.fillStyle = 'rgba(255,255,255,.7)'
        g.font = '10px system-ui'
        g.fillText(band.label, xOf(band.from) - cell / 2 + 3, curveTop + 11)
      }
    }

    // 胶片条：每个缩略图占约 80px，显示它中心位置的帧
    if (previews.length) {
      const aspect = previews[0].width / previews[0].height
      const thumbW = STRIP_H * aspect
      for (let x = PAD; x < total - PAD; x += thumbW) {
        const w = Math.min(thumbW, total - PAD - x)
        const frame = frameAt(x + w / 2)
        const bitmap = previews[frame]
        if (bitmap) g.drawImage(bitmap, 0, 0, bitmap.width * (w / thumbW), bitmap.height, x, stripTop, w, STRIP_H)
        g.strokeStyle = '#1d1a26'
        g.strokeRect(x, stripTop, w, STRIP_H)
      }
    }

    // 动作量曲线
    if (motion?.length) {
      const peak = Math.max(...motion, 1e-6)
      g.beginPath()
      motion.forEach((value, i) => {
        const x = xOf(i), y = curveTop + CURVE_H - 4 - (value / peak) * (CURVE_H - 10)
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y)
      })
      g.strokeStyle = '#a993f5'
      g.lineWidth = 1.5
      g.stroke()
    }

    // 秒刻度
    g.fillStyle = 'rgba(255,255,255,.45)'
    g.font = '10px system-ui'
    let lastSecond = -1
    times.forEach((t, i) => {
      const second = Math.floor(t)
      if (second !== lastSecond) {
        lastSecond = second
        g.fillRect(xOf(i) - cell / 2, curveTop + CURVE_H - 4, 1, 4)
        g.fillText(`${second}s`, xOf(i) - cell / 2 + 2, curveTop + CURVE_H - 6)
      }
    })

    // 次要刻度（中间帧、闭合帧）
    for (const pin of shown.filter(item => !item.major)) {
      const x = xOf(pin.frame)
      g.fillStyle = pin.color
      g.fillRect(x - 1, stripTop - 10, 2, 10 + STRIP_H)
    }

    // 当前帧
    const cx = xOf(current)
    g.fillStyle = 'rgba(251,191,36,.25)'
    g.fillRect(cx - Math.max(cell, 2) / 2, curveTop, Math.max(cell, 2), CURVE_H + STRIP_H)
    g.fillStyle = '#fbbf24'
    g.fillRect(cx - 1, curveTop, 2, CURVE_H + STRIP_H + 4)

    // 主图钉：竖线 + 标签
    g.font = 'bold 11px system-ui'
    for (const pin of shown.filter(item => item.major)) {
      const x = xOf(pin.frame)
      g.fillStyle = pin.color
      g.fillRect(x - 1, LABEL_H - 2, 2, CURVE_H + STRIP_H + 2)
      const text = pin.label
      const w = g.measureText(text).width + 8
      const left = Math.max(1, Math.min(total - w - 1, x - w / 2))
      g.beginPath()
      g.roundRect(left, 3, w, 17, 4)
      g.fill()
      if (pin.warn || hoverPin === pin.id) {
        g.strokeStyle = pin.warn ? '#ef4444' : '#fff'
        g.lineWidth = 2
        g.stroke()
      }
      g.fillStyle = '#fff'
      g.fillText(text, left + 4, 15.5)
    }
    // 当前帧号
    g.font = '11px system-ui'
    const label = `${current} · ${times[current]?.toFixed(2)}s`
    const w = g.measureText(label).width + 8
    const left = Math.max(1, Math.min(total - w - 1, cx - w / 2))
    g.fillStyle = '#fbbf24'
    g.fillRect(left, HEIGHT - 14, w, 14)
    g.fillStyle = '#1d1a26'
    g.fillText(label, left + 4, HEIGHT - 3)
  }, [total, cell, xOf, frameAt, previews, motion, times, bands, shown, current, hoverPin])

  // 当前帧保持在可见范围
  useEffect(() => {
    const box = scroller.current
    if (!box || zoom <= 1) return
    const x = xOf(current)
    if (x < box.scrollLeft + 40 || x > box.scrollLeft + box.clientWidth - 40) box.scrollLeft = x - box.clientWidth / 2
  }, [current, xOf, zoom])

  // 滚轮逐帧，需要非被动监听才能阻止页面滚动
  const latest = useRef({ current, count, onScrub })
  latest.current = { current, count, onScrub }
  useEffect(() => {
    const element = canvas.current!
    const wheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return // 横向滑动交给滚动条
      event.preventDefault()
      const { current: now, count: n, onScrub: scrub } = latest.current
      const step = (event.shiftKey ? 5 : 1) * Math.sign(event.deltaY)
      scrub(Math.max(0, Math.min(n - 1, now + step)))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  const local = (event: React.PointerEvent) => event.clientX - canvas.current!.getBoundingClientRect().left
  const pinAt = (x: number, y: number) => {
    const candidates = pins.filter(pin => pin.draggable && Math.abs(xOf(pin.frame) - x) <= Math.max(6, cell / 2))
    if (!candidates.length) return null
    // 标签行优先主图钉，胶片条上方的刻度区优先次要刻度
    const preferMajor = y < LABEL_H + CURVE_H - 10
    candidates.sort((a, b) => Number(b.major === preferMajor) - Number(a.major === preferMajor) || Math.abs(xOf(a.frame) - x) - Math.abs(xOf(b.frame) - x))
    return candidates[0]
  }

  return (
    <div ref={scroller} className="select-none overflow-x-auto rounded-xl ring-1 ring-black/5">
      <canvas ref={canvas} className="block cursor-crosshair touch-none"
        onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId)
          const x = local(event), y = event.nativeEvent.offsetY
          const pin = onPinMove ? pinAt(x, y) : null
          if (pin) { drag.current = { mode: 'pin', id: pin.id }; setDragFrame({ id: pin.id, frame: pin.frame }); onScrub(pin.frame) }
          else { drag.current = { mode: 'scrub' }; onScrub(frameAt(x)) }
        }}
        onPointerMove={event => {
          const x = local(event)
          const state = drag.current
          if (!state) { setHoverPin(onPinMove ? pinAt(x, event.nativeEvent.offsetY)?.id ?? null : null); return }
          const frame = frameAt(x)
          if (state.mode === 'pin') { setDragFrame({ id: state.id, frame }); onScrub(frame) } else onScrub(frame)
        }}
        onPointerUp={() => {
          const state = drag.current
          drag.current = null
          if (state?.mode === 'pin' && dragFrame) onPinMove?.(state.id, dragFrame.frame)
          setDragFrame(null)
        }}
        onPointerLeave={() => setHoverPin(null)}
        style={{ cursor: hoverPin ? 'ew-resize' : undefined }}
      />
    </div>
  )
}
