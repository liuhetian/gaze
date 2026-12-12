import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cumulative, DIRECTIONS, midpoint, split } from './motion'
import { applyDensify, applyDisabled, autofill, BASE, buildPlan, carryOver, emptySelection, intervals, labelMap, orderProblems, type Plan, ring, type Selection, validateSelection } from './plan'

// test3 的人工 plan：外圈基础帧 + 4 张加密帧，闭合路线 114 → 118 → 122 → 20
const fixture: Plan = JSON.parse(readFileSync(new URL('./fixtures/test3-plan.json', import.meta.url), 'utf8'))

function selectionFrom(plan: Plan): Selection {
  const selection = emptySelection(plan.canvas)
  selection.eye = plan.eye
  selection.radius = plan.radius
  selection.center = plan.poses.center
  for (const direction of DIRECTIONS) {
    selection.main[direction] = plan.poses[direction]
    selection.between[direction] = [1, 2, 3].map(i => plan.poses[`${direction}-${i}`])
  }
  const closing = plan.routes.find(route => route.from === 'up-left-3')!.frames
  selection.closure = closing.slice(1, -1)
  selection.secondUp = closing.at(-2)!
  selection.locked = [...DIRECTIONS]
  return selection
}

const flat = (n: number) => Array.from({ length: n }, (_, i) => (i === 0 ? 0 : 1))

describe('motion', () => {
  it('cumulative 和 midpoint', () => {
    expect(cumulative([0, 1, 2])).toEqual([0, 1, 3])
    expect(midpoint(flat(20), 2, 10)).toBe(6)
    expect(midpoint(flat(20), 2, 3)).toBeNull()
  })
  it('split 在匀速时等分，帧不够时返回全部', () => {
    expect(split(flat(40), 0, 16)).toEqual([4, 8, 12])
    expect(split(flat(40), 0, 3)).toEqual([1, 2])
    // 前慢后快：等分点向后挤
    const curve = Array.from({ length: 17 }, (_, i) => (i <= 8 ? 0.1 : 1))
    const result = split(curve, 0, 16)
    expect(result[0]).toBeGreaterThan(8)
    expect(result).toEqual([...result].sort((a, b) => a - b))
  })
})

describe('plan', () => {
  it('从选帧生成的基础 plan 与人工 plan 的外圈一致', () => {
    const plan = buildPlan(selectionFrom(fixture))
    for (const name of ['center', ...BASE]) expect(plan.poses[name]).toBe(fixture.poses[name])
    expect(plan.routes).toHaveLength(32)
    expect(plan.routes.find(route => route.from === 'up-left-3')!.frames).toEqual([114, 118, 122, 20])
    expect(plan.routes.find(route => route.from === 'up-right-3')!.to).toBe('right')
  })

  it('编号：01 是正右，加密帧从 33 起', () => {
    const labels = labelMap(fixture)
    expect(labels['00']).toBe(fixture.poses.center)
    expect(labels['01']).toBe(fixture.poses.right)
    expect(labels['05']).toBe(fixture.poses['down-right'])
    expect(labels['33']).toBe(60)
    expect(ring(fixture)).toHaveLength(36)
  })

  it('加密：相邻标记合并成一个区间，每个区间只插 1 帧', () => {
    const base = buildPlan(selectionFrom(fixture))
    const curve = flat(230)
    expect(intervals(base, ['05', '06']).map(([a, b]) => [a.label, b.label])).toEqual([['05', '06']])
    expect(intervals(base, ['18']).map(([a, b]) => [a.label, b.label])).toEqual([['17', '18'], ['18', '19']])
    const { plan, notes } = applyDensify(base, ['05', '06'], curve)
    expect(plan.extra_stops).toHaveLength(1)
    expect(notes[0]).toContain('33')
    const route = plan.routes.find(r => r.from === 'down-right')!
    expect(route.frames).toHaveLength(3)
    expect(labelMap(plan)['33']).toBe(route.frames[1])
    // 再加密一次，已有编号不变
    const again = applyDensify(plan, ['10', '11'], curve).plan
    expect(labelMap(again)['33']).toBe(route.frames[1])
    expect(again.extra_stops).toHaveLength(2)
  })

  it('禁停编号校验', () => {
    expect(applyDisabled(fixture, ['19', 'R02', '19']).disabled_stops).toEqual(['19', 'R02'])
    expect(() => applyDisabled(fixture, ['00'])).toThrow()
  })

  it('外圈没变时保留加密和禁停', () => {
    const base = buildPlan(selectionFrom(fixture))
    const densified = applyDisabled(applyDensify(base, ['05'], flat(230)).plan, ['19'])
    const moved = buildPlan({ ...selectionFrom(fixture), radius: 0.2 })
    const kept = carryOver(moved, densified)
    expect(kept.kept).toBe(true)
    expect(kept.plan.radius).toBe(0.2)
    expect(kept.plan.disabled_stops).toEqual(['19'])
    const changed = buildPlan({ ...selectionFrom(fixture), center: 150 })
    expect(carryOver(changed, densified).kept).toBe(false)
  })

  it('自动均分与校验', () => {
    const selection = emptySelection([960, 720])
    const order = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'] as const
    order.forEach((direction, i) => { selection.main[direction] = 20 + i * 12 })
    selection.secondUp = 20 + 8 * 12
    selection.center = 140
    const filled = autofill(selection, flat(200))
    expect(validateSelection(filled)).toEqual([])
    expect(filled.between.up).toEqual([23, 26, 29])
    const last = filled.between['up-left']![2]
    expect(filled.closure).toEqual([midpoint(flat(200), last, filled.secondUp!), filled.secondUp])
    expect(filled.closure[0]).toBeGreaterThan(last)
    // 顺序错了：右在右上之前
    const swapped = autofill({ ...filled, main: { ...filled.main, right: 25 } }, flat(200))
    expect(orderProblems(swapped).has('right')).toBe(true)
    expect(validateSelection(swapped).length).toBeGreaterThan(0)
  })
})
