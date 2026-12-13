// 构图参考图：按画幅和底色画一张半身轮廓 PNG，移植 make_framing.py。
import { canvas2d, rgbColor, toPNG } from './canvas'
import { canvasSize, DEFAULT_LONG_EDGE, parseRatio } from './compose'

const COLORS = {
  background: '#cbcee2',
  face: '#c7bfc4',
  neck: '#b7afb7',
  hair: '#898693',
  clothing: '#777786',
}
type Role = keyof typeof COLORS

// 原稿坐标。两个数表示直线终点，四个数表示二次贝塞尔曲线的控制点和终点。
const SHAPES: [Role, number[][]][] = [
  ['neck', [
    [215, 191], [218, 213, 212, 225], [206, 238, 174, 242],
    [151, 243, 142, 249], [124, 261, 119, 287], [111, 306],
    [96, 317, 94, 338], [93, 350, 99, 360], [381, 360],
    [389, 347, 385, 331], [382, 318, 367, 305], [359, 282],
    [352, 258, 338, 249], [328, 243, 306, 242], [274, 238, 268, 225],
    [262, 214, 265, 191],
  ]],
  ['clothing', [
    [121, 286], [150, 293, 171, 303], [207, 312, 240, 334],
    [273, 312, 309, 303], [331, 292, 359, 286], [365, 303],
    [381, 316, 385, 330], [390, 347, 381, 360], [99, 360],
    [91, 346, 95, 330], [98, 317, 113, 303],
  ]],
  ['hair', [
    [166, 155], [166, 118, 187, 96], [205, 76, 238, 76],
    [269, 75, 290, 97], [309, 114, 313, 147], [322, 178, 308, 200],
    [302, 209, 288, 214], [295, 207, 294, 199], [282, 213, 267, 218],
    [267, 202, 259, 196], [219, 196], [213, 205, 214, 218],
    [199, 214, 189, 204], [188, 212, 193, 216], [172, 208, 167, 193],
    [162, 179, 166, 155],
  ]],
  ['face', [
    [194, 146], [197, 112, 218, 104], [241, 95, 262, 104],
    [281, 114, 286, 145], [282, 169], [278, 189, 262, 203],
    [249, 215, 241, 215], [230, 215, 216, 204], [201, 191, 197, 173],
  ]],
  ['hair', [
    [182, 158], [179, 121, 197, 102], [215, 82, 240, 82],
    [271, 81, 288, 108], [300, 128, 296, 163], [284, 151, 272, 137],
    [253, 115, 240, 111], [220, 116, 208, 132], [196, 151, 182, 158],
  ]],
]

/** 轮廓折线：二次贝塞尔按 32 段取点，和 Python 版一致。 */
export function outline(segments: number[][]): [number, number][] {
  let [x, y] = segments[0]
  const points: [number, number][] = [[x, y]]
  for (const segment of segments.slice(1)) {
    const [endX, endY] = segment.slice(-2)
    if (segment.length === 2) points.push([endX, endY])
    else {
      const [cx, cy] = segment
      for (let step = 1; step <= 32; step++) {
        const t = step / 32, u = 1 - t
        points.push([u * u * x + 2 * u * t * cx + t * t * endX, u * u * y + 2 * u * t * cy + t * t * endY])
      }
    }
    x = endX; y = endY
  }
  return points
}

/** 生成构图参考图 PNG，尺寸同 make_framing.py（长边 1440，按比例取整）。 */
export async function makeFraming(ratioText: string, background: string): Promise<{ png: Blob; name: string }> {
  const [w, h] = parseRatio(ratioText || '4:3')
  const [width, height] = canvasSize([w, h], DEFAULT_LONG_EDGE)
  const palette = { ...COLORS, background: rgbColor(background || COLORS.background) }
  // 先保留原图的胸下裁切和人物比例，再为窄画幅的两侧肩袖留边
  const viewWidth = Math.max((360 * w) / h, 300 / 0.9)
  const viewHeight = (viewWidth * h) / w
  const left = 240 - viewWidth / 2, top = 360 - viewHeight
  const scale = width / viewWidth
  const { canvas, ctx } = canvas2d(width, height)
  ctx.fillStyle = palette.background
  ctx.fillRect(0, 0, width, height)
  for (const [role, segments] of SHAPES) {
    ctx.fillStyle = palette[role]
    ctx.beginPath()
    outline(segments).forEach(([x, y], i) => {
      const px = (x - left) * scale, py = (y - top) * scale
      if (i) ctx.lineTo(px, py)
      else ctx.moveTo(px, py)
    })
    ctx.closePath()
    ctx.fill()
  }
  return { png: await toPNG(canvas), name: `bust-framing-${w}x${h}.png` }
}
