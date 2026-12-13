// 动作量曲线和预填选帧，逐行移植 studio_frames.py 的 head_area / motion_curve / eye_change / suggest。
import type { Direction } from '../core/motion'
import type { Suggestion } from '../store/types'
import { flowBetween, pyramid } from './farneback'
import { median, roundHalfEven, type Plane } from './image'

const DEFAULT_EYE: [number, number] = [0.5, 0.33]
const ORDER: Direction[] = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left']

/** 头部区域 [y0, y1) × [x0, x1)，和 Python 的切片一致。 */
export function headArea(width: number, height: number, eye = DEFAULT_EYE) {
  const x = eye[0] * width, y = eye[1] * height
  return {
    y0: Math.max(0, roundHalfEven(y - 0.225 * height)), y1: roundHalfEven(y + 0.15 * height),
    x0: Math.max(0, roundHalfEven(x - 0.156 * width)), x1: roundHalfEven(x + 0.156 * width),
  }
}

/** 相邻帧之间头部区域的平均光流幅值，第 0 项为 0。每帧的金字塔只算一次。 */
export function motionCurve(grays: Plane<Uint8Array>[], onProgress?: (done: number) => void): number[] {
  const { width, height } = grays[0]
  const area = headArea(width, height)
  const y1 = Math.min(area.y1, height), x1 = Math.min(area.x1, width)
  const curve = [0]
  let previous = pyramid(grays[0])
  for (let i = 1; i < grays.length; i++) {
    const current = pyramid(grays[i])
    const flow = flowBetween(previous, current).data
    let sum = 0, count = 0
    for (let y = area.y0; y < y1; y++) {
      for (let x = area.x0; x < x1; x++) {
        const f = (y * width + x) * 2
        sum += Math.hypot(flow[f], flow[f + 1])
        count++
      }
    }
    curve.push(count ? sum / count : 0)
    previous = current
    onProgress?.(i)
  }
  return curve
}

/** 每一帧眼睛区域和参考帧的平均差。 */
export function eyeChange(grays: Plane<Uint8Array>[], reference: number): number[] {
  const { width, height } = grays[0]
  const w = roundHalfEven(0.3125 * width), h = roundHalfEven(0.12 * height)
  const x = roundHalfEven(DEFAULT_EYE[0] * width - w / 2), y = roundHalfEven(DEFAULT_EYE[1] * height - h / 2)
  const x1 = Math.min(x + w, width), y1 = Math.min(y + h, height)
  const base = grays[reference].data
  return grays.map(gray => {
    let sum = 0
    for (let yy = y; yy < y1; yy++) for (let xx = x; xx < x1; xx++) sum += Math.abs(gray.data[yy * width + xx] - base[yy * width + xx])
    return sum / ((x1 - x) * (y1 - y))
  })
}

/**
 * 按提示词的节奏预填：找抬头到位、第二次抬头、回到平视停稳三个节拍，两次抬头之间八段等时。
 * 只是起点，界面上由人逐个核对。
 */
export function suggest(grays: Plane<Uint8Array>[], times: number[], curve: number[]): Suggestion {
  const count = curve.length
  const step = count > 1 ? median(times.slice(1).map((t, i) => t - times[i])) : 0.04
  const frames = (seconds: number) => Math.max(1, roundHalfEven(seconds / step))
  // 5 点滑动平均，两端按边缘值补齐
  const padded = [curve[0], curve[0], ...curve, curve[count - 1], curve[count - 1]]
  const smooth = curve.map((_, i) => (padded[i] + padded[i + 1] + padded[i + 2] + padded[i + 3] + padded[i + 4]) / 5)
  let peak = 0
  for (let i = 1; i < count; i++) if (smooth[i] > smooth[peak]) peak = i
  const quiet = smooth.map(value => value < 0.1 * smooth[peak])
  const run = frames(0.16)
  let rest: number | null = null
  for (let i = peak; i < count - run; i++) {
    if (quiet.slice(i, i + run).every(Boolean)) { rest = i; break }
  }
  const result: Suggestion = { center: null, main: {}, second_up: null, rest, notes: [] }
  if (rest === null || rest < frames(2.5)) {
    result.notes.push('没找到回到平视后的停稳段，请手动选帧')
    return result
  }

  let center = Math.min(rest + frames(0.32), count - 1)
  const change = eyeChange(grays, Math.min(rest + 2, count - 1)).slice(rest)
  const baseline = median(change.slice(0, Math.max(3, frames(0.3))))
  const threshold = Math.max(baseline * 3, baseline + 4)
  const blinking = change.findIndex(value => value > threshold)
  if (blinking >= 0) {
    result.blink = rest + blinking
    center = Math.max(rest + 1, Math.min(center, rest + blinking - 3))
  } else {
    result.notes.push('没检测到眨眼，正视帧按停稳后 0.3 秒取')
  }
  result.center = center

  const calmest = (low: number, high: number) => {
    low = Math.max(1, low)
    high = Math.min(count - 1, high)
    if (high <= low) return null
    let best = low
    for (let i = low + 1; i <= high; i++) if (smooth[i] < smooth[best]) best = i
    return best
  }
  const up = calmest(frames(0.5), frames(1.3))
  const second = calmest(rest - frames(1.3), rest - frames(0.35))
  if (up === null || second === null || second - up < 16) {
    result.notes.push('没找到两次抬头，请手动选主方向')
    return result
  }
  result.main = Object.fromEntries(ORDER.map((name, i) => [name, roundHalfEven(up + ((second - up) * i) / 8)]))
  result.second_up = second
  result.notes.push('主方向按两次抬头之间等时预填，请逐个核对')
  return result
}
