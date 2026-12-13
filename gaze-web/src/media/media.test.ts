import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { contentBox } from './bars'
import { blackEdgeWidth } from './boards'
import { canvasSize, figureBox, layout, parseRatio } from './compose'
import { findTransformECC } from './ecc'
import { farneback } from './farneback'
import { outline } from './framing'
import { gaussianBlur, medianPillow, resize, roundHalfEven, type Plane } from './image'
import { parseMp4, presentationOrder } from './mp4'
import { headArea, suggest } from './suggest'

/** 平滑的伪随机纹理，适合测光流和配准。 */
function texture(width: number, height: number, dx = 0, dy = 0): Plane<Uint8Array> {
  const data = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x - dx, v = y - dy
      data[y * width + x] = Math.round(128 + 50 * Math.sin(u / 7) * Math.cos(v / 9) + 40 * Math.sin((u + v) / 13) + 20 * Math.cos(u / 3.1 - v / 4.3))
    }
  }
  return { data, width, height }
}

describe('image', () => {
  it('round 和 Python 一样五成双', () => {
    expect([0.5, 1.5, 2.5, 3.5, -0.5, 2.4, 2.6].map(roundHalfEven)).toEqual([0, 2, 2, 4, 0, 2, 3])
  })

  it('INTER_AREA 整数倍缩小是块平均', () => {
    const src = Uint8Array.from([0, 2, 4, 6, 10, 12, 14, 16])
    expect(Array.from(resize(src, 4, 2, 1, 2, 1, 'area'))).toEqual([6, 10])
  })

  it('Pillow 的中位数取法', () => {
    expect(medianPillow([0, 0, 200, 200])).toBe(200)
    expect(medianPillow([0, 0, 0, 200])).toBe(0)
  })
})

describe('mp4', () => {
  const video = new URL('../../../tests/test3/video1.mp4', import.meta.url).pathname
  it.skipIf(!existsSync(video))('读出 test3 环转视频的样本表', () => {
    const bytes = readFileSync(video)
    const track = parseMp4(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    expect(track.codec).toMatch(/^avc1\.64/)
    expect([track.width, track.height]).toEqual([1664, 1248])
    expect(track.samples).toHaveLength(226)
    expect(track.fps).toBeCloseTo(25, 3)
    expect(track.samples[0].key).toBe(true)
    expect(presentationOrder(track)).toEqual(track.samples.map((_, i) => i)) // 没有 B 帧
  })
})

describe('farneback', () => {
  it('整体平移 2 像素时估出约 2 像素的光流', () => {
    const prev = texture(160, 120), next = texture(160, 120, 2, -1)
    const flow = farneback(prev, next)
    let sx = 0, sy = 0, n = 0
    for (let y = 30; y < 90; y++) for (let x = 40; x < 120; x++) { sx += flow.data[(y * 160 + x) * 2]; sy += flow.data[(y * 160 + x) * 2 + 1]; n++ }
    expect(sx / n).toBeCloseTo(2, 0)
    expect(sy / n).toBeCloseTo(-1, 0)
  })
})

describe('ecc', () => {
  it('还原已知的平移', () => {
    const template = gaussianBlur(texture(120, 90), 5, 0)
    const input = gaussianBlur(texture(120, 90, 3, -2), 5, 0)
    const result = findTransformECC({ ...template, data: Float32Array.from(template.data) }, { ...input, data: Float32Array.from(input.data) })
    expect(result.rho).toBeGreaterThan(0.95)
    expect(result.map[2]).toBeCloseTo(3, 0)
    expect(result.map[5]).toBeCloseTo(-2, 0)
  })
})

describe('contentBox', () => {
  it('找出左右黑边和下方白边', () => {
    const frames = [0, 1, 2, 3, 4].map(seed => {
      const plane = texture(200, 120, seed * 3, seed)
      for (let y = 0; y < 120; y++) {
        for (let x = 0; x < 200; x++) {
          if (x < 6 || x >= 195) plane.data[y * 200 + x] = 5
          if (y >= 118) plane.data[y * 200 + x] = 252
        }
      }
      return plane
    })
    expect(contentBox(frames)).toEqual([6, 0, 195, 118])
  })
})

describe('suggest', () => {
  it('停稳后没有眨眼时按 0.3 秒取正视帧，主方向按两次抬头等分', () => {
    const count = 226
    const times = Array.from({ length: count }, (_, i) => i * 0.04)
    // 0.4 秒起动，1 秒附近和 7.6 秒附近两次放慢，8.2 秒后停稳
    const curve = times.map(t => (t < 0.4 ? 0.02 : t < 8.2 ? (Math.abs(t - 1) < 0.1 || Math.abs(t - 7.6) < 0.1 ? 0.3 : 1) : 0.02))
    const grays = times.map(() => ({ data: new Uint8Array(32 * 24).fill(100), width: 32, height: 24 }))
    const result = suggest(grays, times, curve)
    expect(result.rest).toBe(207)
    expect(result.center).toBe(215)
    expect(result.notes[0]).toContain('没检测到眨眼')
    expect(result.main.up).toBeDefined()
    expect(result.second_up! - result.main.up!).toBeGreaterThanOrEqual(16)
  })

  it('头部区域和 Python 切片一致', () => {
    expect(headArea(320, 240)).toEqual({ y0: 25, y1: 115, x0: 110, x1: 210 })
  })
})

describe('compose', () => {
  it('画幅约分后取最大整数尺寸', () => {
    expect(parseRatio('16:9')).toEqual([16, 9])
    expect(parseRatio('1080x1440')).toEqual([3, 4])
    expect(canvasSize(parseRatio('4:3'))).toEqual([1440, 1080])
    expect(canvasSize(parseRatio('9:16'))).toEqual([810, 1440])
  })

  it('人物范围、报告文字', () => {
    const width = 100, height = 100
    const alpha = new Uint8Array(width * height)
    for (let y = 20; y < 100; y++) for (let x = 30; x < 70; x++) alpha[y * width + x] = 255
    const figure = figureBox(alpha, width, height)
    expect(figure.box).toEqual([30, 20, 70, 100])
    expect(figure.center).toBeCloseTo(50)
    expect(figure.transparent).toBeCloseTo(0.68)
    const plan = layout(figure, [width, height], [1440, 1080], { background: '#cbcee2', top: 0.13, width: 0.6, shiftX: 0 })
    expect(plan.report).toBe('画布 1440×1080  底色 #cbcee2  顶部留白 13%  最宽处占画宽 60%  保留的人物高度 54%  原图透明区域 68%')
    expect(plan.notes[0]).toBe('原图被放大了 21.60 倍，画面会偏软。可以生成更大的原图，或减小画布')
  })

  it('没有透明背景时报错', () => {
    expect(() => figureBox(new Uint8Array(100).fill(255), 10, 10)).toThrow('没有透明背景')
  })
})

describe('boards', () => {
  it('黑条宽度包括缩放留下的暗列', () => {
    const width = 400, height = 80
    const data = new Uint8Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = x < 4 ? 0 : x === 4 ? 120 : 200
    expect(blackEdgeWidth({ data, width, height })).toBe(5)
  })

  it('没有黑条时为 0', () => {
    expect(blackEdgeWidth({ data: new Uint8Array(400 * 80).fill(200), width: 400, height: 80 })).toBe(0)
  })
})

describe('framing', () => {
  it('二次贝塞尔按 32 段取点', () => {
    const points = outline([[0, 0], [10, 0], [10, 10, 0, 10]])
    expect(points).toHaveLength(1 + 1 + 32)
    expect(points.at(-1)).toEqual([0, 10])
  })
})
