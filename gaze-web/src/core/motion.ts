// 动作量曲线上的计算：累计、居中帧、按动作量等分。都是纯函数。

export const DIRECTIONS = ['right', 'down-right', 'down', 'down-left', 'left', 'up-left', 'up', 'up-right'] as const
export type Direction = (typeof DIRECTIONS)[number]
/** 原片里经过各主方向的先后顺序：先抬头到正上，再顺时针一圈 */
export const SOURCE_ORDER: Direction[] = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left']

export function cumulative(curve: number[]): number[] {
  let total = 0
  return curve.map(value => (total += value))
}

/** a、b 之间累计动作量居中的帧（不含两端），没有中间帧时返回 null。 */
export function midpoint(curve: number[], a: number, b: number): number | null {
  const [low, high] = a < b ? [a, b] : [b, a]
  if (high - low < 2) return null
  const total = cumulative(curve)
  const target = (total[low] + total[high]) / 2
  let best = low + 1
  for (let frame = low + 1; frame < high; frame++) {
    if (Math.abs(total[frame] - target) < Math.abs(total[best] - target)) best = frame
  }
  return best
}

/** 把 a→b 按累计动作量等分成 parts 段，返回中间 parts-1 个严格递增的帧号。帧不够时返回能取到的全部。 */
export function split(curve: number[], a: number, b: number, parts = 4): number[] {
  const inner: number[] = []
  for (let frame = a + 1; frame < b; frame++) inner.push(frame)
  const wanted = parts - 1
  if (inner.length <= wanted) return inner
  const total = cumulative(curve)
  const result: number[] = []
  for (let i = 1; i < parts; i++) {
    const target = total[a] + ((total[b] - total[a]) * i) / parts
    const first = result.length ? result[result.length - 1] + 1 : a + 1
    const last = b - (wanted - result.length) // 给后面的帧留位置
    let best = first
    for (let frame = first; frame <= last; frame++) {
      if (Math.abs(total[frame] - target) < Math.abs(total[best] - target)) best = frame
    }
    result.push(best)
  }
  return result
}

/** 主方向在原片顺序里的下一个停点：左上之后是第二次抬头。 */
export function nextInSource(direction: Direction, main: Partial<Record<Direction, number | null>>, secondUp: number | null) {
  const index = SOURCE_ORDER.indexOf(direction)
  return index === SOURCE_ORDER.length - 1 ? secondUp : main[SOURCE_ORDER[index + 1]] ?? null
}

/** 闭合路线：左上之后的最后一张中间帧 → (居中帧) → 第二次抬头，再接回第一次抬头。 */
export function closureFrames(curve: number[], lastBetween: number | undefined, secondUp: number | null): number[] {
  if (lastBetween === undefined || secondUp === null || secondUp <= lastBetween) return []
  const middle = midpoint(curve, lastBetween, secondUp)
  return middle === null ? [secondUp] : [middle, secondUp]
}
