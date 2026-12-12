import { useEffect, useRef, useState } from 'react'
import type { FrameSet } from './frames'

export interface CircleEdit {
  eye: [number, number]
  radius: number
  onChange: (eye: [number, number], radius: number) => void
}

/**
 * 当前帧大图。拖动时显示常驻的小位图，停下约 80 ms 后换成原尺寸。
 * 可叠一张半透明对比帧、扫动范围热区，以及眼心和正视区圆（找圆模式下可编辑）。
 */
export function FrameView({ frames, index, canvasSize, compare, compareAlpha = 0.5, heat, circle, editCircle }: {
  frames: FrameSet
  index: number
  canvasSize: [number, number]
  compare?: number | null
  compareAlpha?: number
  heat?: ImageData | null
  circle?: { eye: [number, number]; radius: number } | null
  editCircle?: CircleEdit | null
}) {
  const element = useRef<HTMLCanvasElement>(null)
  const [full, setFull] = useState<{ index: number; bitmap: ImageBitmap } | null>(null)
  const [w, h] = canvasSize
  // 两次点击定双眼：第一次点的位置先存着
  const [firstEye, setFirstEye] = useState<[number, number] | null>(null)
  const dragging = useRef(false)

  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => frames.full(index).then(bitmap => alive && setFull({ index, bitmap })), 80)
    return () => { alive = false; clearTimeout(timer) }
  }, [frames, index])

  useEffect(() => {
    const canvas = element.current!
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext('2d')!
    const base = full?.index === index ? full.bitmap : frames.previews[index]
    if (base) g.drawImage(base, 0, 0, w, h)
    if (compare != null && frames.previews[compare]) {
      g.globalAlpha = compareAlpha
      g.drawImage(frames.previews[compare], 0, 0, w, h)
      g.globalAlpha = 1
    }
    if (heat) {
      const layer = new OffscreenCanvas(heat.width, heat.height)
      layer.getContext('2d')!.putImageData(heat, 0, 0)
      g.drawImage(layer, 0, 0, w, h)
    }
    const shape = editCircle ?? circle
    if (shape) {
      const [ex, ey] = [shape.eye[0] * w, shape.eye[1] * h]
      const r = shape.radius * h
      g.lineWidth = 3
      g.strokeStyle = 'rgba(99,102,241,.95)'
      g.fillStyle = 'rgba(99,102,241,.12)'
      g.beginPath(); g.arc(ex, ey, r, 0, Math.PI * 2); g.fill(); g.stroke()
      g.fillStyle = '#6366f1'
      g.beginPath(); g.arc(ex, ey, 6, 0, Math.PI * 2); g.fill()
      if (editCircle) {
        g.fillStyle = '#fff'
        g.beginPath(); g.arc(ex + r, ey, 8, 0, Math.PI * 2); g.fill(); g.stroke()
      }
    }
    if (firstEye) {
      g.fillStyle = '#f59e0b'
      g.beginPath(); g.arc(firstEye[0] * w, firstEye[1] * h, 6, 0, Math.PI * 2); g.fill()
    }
  }, [frames, index, full, compare, compareAlpha, heat, circle, editCircle, firstEye, w, h])

  const point = (event: React.PointerEvent): [number, number] => {
    const box = element.current!.getBoundingClientRect()
    return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height]
  }

  return (
    <canvas ref={element} className={`block max-h-full max-w-full rounded-lg bg-soft-2 object-contain shadow-card ${editCircle ? 'cursor-crosshair' : ''}`}
      style={{ aspectRatio: `${w} / ${h}` }}
      onPointerDown={event => {
        if (!editCircle) return
        const [x, y] = point(event)
        const { eye, radius } = editCircle
        const handle = Math.hypot((x - eye[0] - radius * h / w) * w, (y - eye[1]) * h)
        if (handle < 16 * (w / element.current!.getBoundingClientRect().width)) {
          dragging.current = true
          event.currentTarget.setPointerCapture(event.pointerId)
          return
        }
        if (!firstEye) setFirstEye([x, y])
        else {
          editCircle.onChange([(firstEye[0] + x) / 2, (firstEye[1] + y) / 2], radius)
          setFirstEye(null)
        }
      }}
      onPointerMove={event => {
        if (!dragging.current || !editCircle) return
        const [x, y] = point(event)
        const { eye } = editCircle
        const radius = Math.hypot((x - eye[0]) * w, (y - eye[1]) * h) / h
        editCircle.onChange(eye, Math.max(0.03, Math.min(0.6, radius)))
      }}
      onPointerUp={() => { dragging.current = false }}
    />
  )
}

/** 八个方向帧和正视帧的平均差异画成红色热区：头部转动时一直在变，长发、肩膀只偶尔变，平均后头部最突出。 */
export function sweepHeat(previews: ImageBitmap[], center: number, others: number[]): ImageData | null {
  if (!previews[center] || others.some(i => !previews[i])) return null
  const width = 200, height = Math.round(200 * previews[center].height / previews[center].width)
  const canvas = new OffscreenCanvas(width, height)
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  const gray = (index: number) => {
    g.drawImage(previews[index], 0, 0, width, height)
    const data = g.getImageData(0, 0, width, height).data
    const result = new Float32Array(width * height)
    for (let i = 0; i < result.length; i++) result[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
    return result
  }
  const base = gray(center)
  const sum = new Float32Array(width * height)
  for (const index of others) {
    const other = gray(index)
    for (let i = 0; i < sum.length; i++) sum[i] += Math.abs(other[i] - base[i])
  }
  const out = new ImageData(width, height)
  for (let i = 0; i < sum.length; i++) {
    const value = Math.min(1, Math.max(0, (sum[i] / others.length - 18) / 30))
    out.data[i * 4] = 239; out.data[i * 4 + 1] = 68; out.data[i * 4 + 2] = 68
    out.data[i * 4 + 3] = Math.round(value * 150)
  }
  return out
}
