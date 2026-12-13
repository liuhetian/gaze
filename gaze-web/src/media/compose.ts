// 平视图合成：把透明背景的半身像铺到纯色画布上，移植 compose_bust.py。
// 人物水平居中，最高点上方留出指定的顶部留白，最宽处占画宽的指定比例，下沿贴齐画布底边。
import { canvas2d, readImage, rgbColor, toPNG } from './canvas'
import { roundHalfEven } from './image'

export const DEFAULT_LONG_EDGE = 1440
const SOLID = 32 // 透明度高于这个值才算人物，忽略抠图边缘的淡淡一圈

// ---------- 画幅（make_framing.dimensions / parse_ratio） ----------

function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a }

export function dimensions(value: string): [number, number] {
  const match = /^\s*(\d+)\s*[:：∶/xX×]\s*(\d+)\s*$/.exec(value)
  if (!match) throw new Error('请使用 宽:高 或 宽x高，例如 3:4 或 1080x1440')
  const width = Number(match[1]), height = Number(match[2])
  if (Math.min(width, height) < 1) throw new Error('宽和高都必须大于零')
  return [width, height]
}

/** 约分后的宽高比。 */
export function parseRatio(value: string): [number, number] {
  const [w, h] = dimensions(value)
  const d = gcd(w, h)
  return [w / d, h / d]
}

/** compose_bust.canvas_size：长边不超过 longEdge、能精确表示比例的最大整数尺寸。 */
export function canvasSize([w, h]: [number, number], longEdge = DEFAULT_LONG_EDGE): [number, number] {
  const multiple = Math.floor(longEdge / Math.max(w, h))
  if (multiple < 1) throw new Error(`长边至少需要 ${Math.max(w, h)} 像素才能精确表示 ${w}:${h}，可用 --size 指定像素尺寸`)
  return [w * multiple, h * multiple]
}

// ---------- 人物范围 ----------

export interface Figure {
  /** 外接框 [left, upper, right, lower)，同 Pillow getbbox */
  box: [number, number, number, number]
  /** 按不透明度加权的水平重心（像素） */
  center: number
  /** 透明像素的比例 */
  transparent: number
}

/** compose_bust.figure_box。alpha 是逐像素透明度。 */
export function figureBox(alpha: ArrayLike<number>, width: number, height: number): Figure {
  let left = width, upper = height, right = 0, lower = 0, solidCount = 0, minimum = 255
  const columns = new Uint32Array(width)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = alpha[y * width + x]
      if (a < minimum) minimum = a
      if (a > SOLID) {
        solidCount++
        columns[x]++
        if (x < left) left = x
        if (x >= right) right = x + 1
        if (y < upper) upper = y
        if (y >= lower) lower = y + 1
      }
    }
  }
  if (!solidCount) throw new Error('图里没有不透明的内容')
  const transparent = 1 - solidCount / (width * height)
  if (minimum > SOLID || transparent < 0.05) throw new Error('这张图没有透明背景。请让生成工具输出透明底，或改走实色背景的做法')
  // Pillow 把 0/255 的掩码按列 BOX 缩成一行，得到每列的平均值（取整到 0..255）
  let weight = 0, moment = 0
  for (let x = 0; x < width; x++) {
    const value = Math.round((255 * columns[x]) / height)
    weight += value
    moment += (x + 0.5) * value
  }
  return { box: [left, upper, right, lower], center: moment / weight, transparent }
}

// ---------- 排版 ----------

export interface ComposeParams { background: string; top: number; width: number; shiftX: number }

export interface Layout {
  size: [number, number]
  scale: number
  /** 缩放后人物图的尺寸和在画布上的左上角 */
  target: [number, number]
  x: number
  y: number
  /** 「画布 1440×1080  底色 …」一行报告 */
  report: string
  notes: string[]
}

const percent = (value: number) => `${roundHalfEven(value * 100)}%`

/** compose_bust.compose 的几何部分，纯函数。 */
export function layout(figure: Figure, imageSize: [number, number], size: [number, number], params: ComposeParams): Layout {
  const [canvasW, canvasH] = size
  const { top, width, shiftX } = params
  const [left, upper, right, lower] = figure.box
  const boxW = right - left, boxH = lower - upper
  const notes: string[] = []
  let scale = (width * canvasW) / boxW
  const needed = ((1 - top) * canvasH) / boxH // 让人物下沿够到画布底边所需的最小倍数
  if (scale < needed) scale = needed
  if ((scale * boxW) / canvasW > width + 0.01) notes.push(`人物不够长，已放大到下沿贴齐底边，最宽处实际占画宽 ${percent((scale * boxW) / canvasW)}`)
  if (scale * boxW > canvasW) notes.push('人物比画布宽，两侧会被裁掉。可以调小 --width，或换一张下沿更低的半身像')
  if (scale > 1.05) notes.push(`原图被放大了 ${(roundHalfEven(scale * 100) / 100).toFixed(2)} 倍，画面会偏软。可以生成更大的原图，或减小画布`)

  const target: [number, number] = [Math.max(1, roundHalfEven(imageSize[0] * scale)), Math.max(1, roundHalfEven(imageSize[1] * scale))]
  const x = roundHalfEven(canvasW / 2 - figure.center * scale + shiftX * canvasW)
  const y = roundHalfEven(top * canvasH - upper * scale)
  const kept = Math.min(1, (canvasH - top * canvasH) / (boxH * scale))
  const report = [
    ['画布', `${canvasW}×${canvasH}`],
    ['底色', params.background],
    ['顶部留白', percent(top)],
    ['最宽处占画宽', percent((scale * boxW) / canvasW)],
    ['保留的人物高度', percent(kept)],
    ['原图透明区域', percent(figure.transparent)],
  ].map(([key, value]) => `${key} ${value}`).join('  ')
  return { size, scale, target, x, y, report, notes }
}

export interface ComposeOptions { ratio: string; background: string; top: number; width: number; shiftX: number }

/** 合成平视图。返回 PNG 和报告行（第一行是报告，后面是「注意：」提示），和 compose_bust.py 的输出一致。 */
export async function composeBust(source: Blob, options: ComposeOptions): Promise<{ png: Blob; report: string[] }> {
  if (!(options.top >= 0 && options.top < 0.9) || !(options.width > 0 && options.width <= 1)) {
    throw new Error('--top 需在 0 到 0.9 之间，--width 需在 0 到 1 之间')
  }
  const background = rgbColor(options.background)
  const size = canvasSize(parseRatio(options.ratio || '4:3'))
  const image = await readImage(source)
  const alpha = new Uint8Array(image.width * image.height)
  for (let i = 0; i < alpha.length; i++) alpha[i] = image.data[i * 4 + 3]
  const figure = figureBox(alpha, image.width, image.height)
  const plan = layout(figure, [image.width, image.height], size, { ...options, background })

  const { canvas, ctx } = canvas2d(...size)
  ctx.fillStyle = background
  ctx.fillRect(0, 0, ...size)
  // canvas 按预乘透明度插值，缩放时不会在边缘带出原背景的颜色
  const bitmap = await createImageBitmap(source)
  ctx.drawImage(bitmap, plan.x, plan.y, ...plan.target)
  bitmap.close()
  return { png: await toPNG(canvas), report: [plan.report, ...plan.notes.map(note => '注意：' + note)] }
}
