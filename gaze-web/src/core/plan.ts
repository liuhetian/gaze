// 选帧 → plan.json，以及加密、禁停对 plan 的修改。全部是纯函数。
//
// 编号与 workbench.html 一致：00 正视；01–32 外圈基础帧，自正右起顺时针；
// 33 起是加密补进来的帧，按 extra_stops 的顺序；R01–R08 是回正中圈停点。
import { closureFrames, cumulative, DIRECTIONS, type Direction, midpoint, nextInSource, SOURCE_ORDER, split } from './motion'

export interface Selection {
  canvas: [number, number]
  /** 双眼中点，归一化坐标 */
  eye: [number, number]
  /** 正视区半径，占画面高度的比例 */
  radius: number
  center: number | null
  main: Partial<Record<Direction, number | null>>
  secondUp: number | null
  /** 每个主方向之后（原片顺序）的 3 张中间帧 */
  between: Partial<Record<Direction, number[]>>
  /** 闭合路线经过的帧：左上-3 之后、接回第一次抬头之前 */
  closure: number[]
  /** 手动改过中间帧的方向，自动均分时跳过 */
  locked: Direction[]
}

export interface Route { from: string; to: string; frames: number[]; duration_ms?: number }

export interface Plan {
  canvas: [number, number]
  eye: [number, number]
  radius: number
  poses: Record<string, number>
  routes: Route[]
  extra_stops: string[]
  disabled_stops: string[]
}

export class PlanError extends Error {}

export const BASE = DIRECTIONS.flatMap(direction => [direction, `${direction}-1`, `${direction}-2`, `${direction}-3`])

export function emptySelection(canvas: [number, number]): Selection {
  return { canvas, eye: [0.5, 0.33], radius: 0.18, center: null, main: {}, secondUp: null, between: {}, closure: [], locked: [] }
}

/** 按动作量重新均分没锁定的中间帧，并重算闭合路线。 */
export function autofill(selection: Selection, curve: number[]): Selection {
  const between = { ...selection.between }
  for (const direction of SOURCE_ORDER) {
    if (selection.locked.includes(direction)) continue
    const a = selection.main[direction]
    const b = nextInSource(direction, selection.main, selection.secondUp)
    between[direction] = a != null && b != null && b > a ? split(curve, a, b) : []
  }
  const closure = closureFrames(curve, between['up-left']?.at(-1), selection.secondUp)
  return { ...selection, between, closure }
}

/** 原片顺序的全部外圈帧，用于检查递增。 */
export function sourceSequence(selection: Selection): { label: string; frame: number }[] {
  const result: { label: string; frame: number }[] = []
  for (const direction of SOURCE_ORDER) {
    const frame = selection.main[direction]
    if (frame != null) result.push({ label: direction, frame })
    ;(selection.between[direction] ?? []).forEach((value, i) => result.push({ label: `${direction}-${i + 1}`, frame: value }))
  }
  if (selection.secondUp != null) result.push({ label: 'second-up', frame: selection.secondUp })
  return result
}

/** 选帧的问题列表，空表示可以打包。 */
export function validateSelection(selection: Selection): string[] {
  const problems: string[] = []
  if (selection.center == null) problems.push('还没选正视帧')
  for (const direction of SOURCE_ORDER) {
    if (selection.main[direction] == null) problems.push(`还没选主方向 ${direction}`)
    else if ((selection.between[direction] ?? []).length !== 3) problems.push(`${direction} 之后的 3 张中间帧不全（帧不够或下一个方向在它前面）`)
  }
  if (selection.secondUp == null) problems.push('还没选第二次抬头')
  if (!(selection.radius > 0)) problems.push('还没定正视区半径')
  if (problems.length) return problems
  const sequence = [...sourceSequence(selection).map(item => item.frame)]
  sequence.splice(sequence.length - 1, 0, ...selection.closure.filter(frame => frame !== selection.secondUp))
  if (sequence.some((frame, i) => i > 0 && frame <= sequence[i - 1])) {
    problems.push('帧号应按 上 → 右上 → 右 → … → 左上 → 第二次抬头 的顺序递增')
  }
  if (new Set([...sequence, selection.center]).size !== sequence.length + 1) problems.push('有帧被重复使用')
  return problems
}

/** 原片顺序里不递增的帧（标红用）。 */
export function orderProblems(selection: Selection): Set<string> {
  const sequence = sourceSequence(selection)
  const bad = new Set<string>()
  sequence.forEach((item, i) => {
    if (i > 0 && item.frame <= sequence[i - 1].frame) { bad.add(item.label); bad.add(sequence[i - 1].label) }
  })
  return bad
}

export function buildPlan(selection: Selection): Plan {
  const problems = validateSelection(selection)
  if (problems.length) throw new PlanError(problems.join('；'))
  const poses: Record<string, number> = { center: selection.center! }
  for (const direction of DIRECTIONS) {
    poses[direction] = selection.main[direction]!
    selection.between[direction]!.forEach((frame, i) => { poses[`${direction}-${i + 1}`] = frame })
  }
  const routes = BASE.map((name, i) => {
    const following = BASE[(i + 1) % BASE.length]
    const frames = [poses[name], poses[following]]
    if (name === 'up-left-3') frames.splice(1, 0, ...selection.closure)
    return { from: name, to: following, frames }
  })
  const round = (value: number) => Math.round(value * 10000) / 10000
  return {
    canvas: [...selection.canvas], eye: [round(selection.eye[0]), round(selection.eye[1])], radius: round(selection.radius),
    poses, routes, extra_stops: [], disabled_stops: [],
  }
}

/** 外圈 32 帧、正视和闭合帧的指纹。相同则加密和禁停可以沿用。 */
function baseSignature(plan: Plan) {
  const extra = new Set(plan.extra_stops.map(name => plan.poses[name]))
  const closing = plan.routes.filter(route => route.from === 'up-left-3').flatMap(route => route.frames)
  return JSON.stringify([plan.canvas, ['center', ...BASE].map(name => plan.poses[name]), closing.filter(frame => !extra.has(frame))])
}

/** 重新从选帧生成 plan 时，外圈没变就保留之前的加密帧和禁停，只更新圆心和半径。 */
export function carryOver(next: Plan, previous: Plan | undefined): { plan: Plan; kept: boolean } {
  if (!previous || baseSignature(next) !== baseSignature(previous)) return { plan: next, kept: false }
  return { plan: { ...structuredClone(previous), canvas: next.canvas, eye: next.eye, radius: next.radius }, kept: true }
}

/** 九张主姿态和画布的指纹。变了的话回正九宫格及其下游都要重做。 */
export function boardsSignature(plan: Plan) {
  return JSON.stringify([plan.canvas, ['center', ...DIRECTIONS].map(name => plan.poses[name])])
}

interface Stop { label: string; name: string; route: number; position: number }

/** 外圈停点序列，顺时针。 */
export function ring(plan: Plan): Stop[] {
  const extraFrames = new Map(plan.extra_stops.map(name => [plan.poses[name], name]))
  const routes = new Map(plan.routes.map((route, index) => [route.from, { route, index }]))
  const result: Stop[] = []
  BASE.forEach((name, i) => {
    const entry = routes.get(name)
    if (!entry) throw new PlanError(`plan 里缺少从 ${name} 出发的外圈路线`)
    result.push({ label: String(i + 1).padStart(2, '0'), name, route: entry.index, position: 0 })
    entry.route.frames.slice(1, -1).forEach((frame, j) => {
      const stop = extraFrames.get(frame)
      if (stop) result.push({ label: String(33 + plan.extra_stops.indexOf(stop)), name: stop, route: entry.index, position: j + 1 })
    })
  })
  return result
}

/** {编号: 原片帧号}，含 00。 */
export function labelMap(plan: Plan): Record<string, number> {
  const result: Record<string, number> = { '00': plan.poses.center }
  for (const stop of ring(plan)) result[stop.label] = plan.poses[stop.name]
  return result
}

/** 加密标记 → 相邻停点区间。相邻的标记合并成一个区间，单独的标记取它和两侧邻居。 */
export function intervals(plan: Plan, labels: string[]): [Stop, Stop][] {
  const stops = ring(plan)
  const known = new Set(stops.map(stop => stop.label))
  const unknown = labels.filter(label => !known.has(label))
  if (unknown.length) throw new PlanError('没有这些编号：' + unknown.join('、'))
  const marked = new Set(labels)
  const count = stops.length
  const chosen = new Set<number>()
  stops.forEach((stop, i) => {
    if (!marked.has(stop.label)) return
    const before = marked.has(stops[(i - 1 + count) % count].label)
    const after = marked.has(stops[(i + 1) % count].label)
    if (after) chosen.add(i)
    if (!before && !after) { chosen.add((i - 1 + count) % count); chosen.add(i) }
  })
  return [...chosen].sort((a, b) => a - b).map(i => [stops[i], stops[(i + 1) % count]])
}

/** 在标记的每个区间里插 1 帧动作量居中的原片帧。新帧追加到 extra_stops 末尾，已有编号不变。 */
export function applyDensify(input: Plan, labels: string[], curve: number[]): { plan: Plan; notes: string[] } {
  const plan = structuredClone(input)
  const notes: string[] = []
  const used = new Set(Object.values(plan.poses))
  const total = cumulative(curve)
  for (const [start, end] of intervals(plan, labels)) {
    const frames = plan.routes[start.route].frames
    // 同一条路线里前面的区间可能刚插过帧，位置按帧号重新找
    const first = frames.indexOf(plan.poses[start.name])
    const last = end.route === start.route ? frames.indexOf(plan.poses[end.name], first + 1) : frames.length - 1
    let best: { amount: number; position: number; frame: number } | null = null
    for (let position = first; position < last; position++) {
      const a = frames[position], b = frames[position + 1]
      if (b - a < 2) continue // 接回第一次抬头的那一跳帧号是倒退的，不能插
      let middle = midpoint(curve, a, b)
      if (middle === null || used.has(middle)) {
        const target = (total[a] + total[b]) / 2
        middle = null
        for (let frame = a + 1; frame < b; frame++) {
          if (!used.has(frame) && (middle === null || Math.abs(total[frame] - target) < Math.abs(total[middle] - target))) middle = frame
        }
        if (middle === null) continue
      }
      const amount = total[b] - total[a]
      if (!best || amount > best.amount) best = { amount, position, frame: middle }
    }
    if (!best) { notes.push(`${start.label} → ${end.label} 之间已经没有可插的原片帧`); continue }
    const name = `extra-${best.frame}`
    frames.splice(best.position + 1, 0, best.frame)
    plan.poses[name] = best.frame
    plan.extra_stops.push(name)
    used.add(best.frame)
    notes.push(`${start.label} → ${end.label} 插入原片第 ${best.frame} 帧，编号 ${32 + plan.extra_stops.length}`)
  }
  return { plan, notes }
}

export function applyDisabled(input: Plan, labels: string[]): Plan {
  const bad = labels.filter(label => !/^(?!00$)[0-9]{2,}$|^R0[1-8]$/.test(label))
  if (bad.length) throw new PlanError('禁停编号不合法：' + bad.join('、'))
  return { ...structuredClone(input), disabled_stops: [...new Set(labels)] }
}

/** 反馈里的编号分成外圈和回正路线两组。 */
export function splitLabels(labels: string[]) {
  return { outer: labels.filter(label => !label.startsWith('R')), inner: labels.filter(label => label.startsWith('R')) }
}
