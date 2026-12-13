// 回正九宫格：清理姿态图的窄黑边，拼出同画幅的回正视频首尾图，移植 make_boards.py。
import { canvas2d, readImage, toPNG } from './canvas'
import { lumaPillow, medianPillow, roundHalfEven, type Plane } from './image'

export const COMPASS = ['up-left', 'up', 'up-right', 'left', 'center', 'right', 'down-left', 'down', 'down-right'] as const

/** 取出 [x0, x1) × [y0, y1) 的像素值。 */
function crop(plane: Plane<Uint8Array>, x0: number, y0: number, x1: number, y1: number) {
  const values = new Uint8Array((x1 - x0) * (y1 - y0))
  let i = 0
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) values[i++] = plane.data[y * plane.width + x]
  return values
}

/** make_boards.black_edge_width：左边黑条有几列。 */
export function blackEdgeWidth(luminance: Plane<Uint8Array>): number {
  const { width, height } = luminance
  if (width < 5) return 0
  // 避开四角，那里可能混进垂直方向的黑边
  const top = Math.floor(height / 20)
  const bottom = height - top
  const edge = crop(luminance, 0, top, 1, bottom)
  let dark = 0
  for (const value of edge) if (value < 40) dark++
  if (dark < 0.85 * edge.length) return 0

  const limit = Math.min(32, Math.max(3, Math.floor(width / 40)), width - 2)
  const background = medianPillow(crop(luminance, limit, top, Math.min(2 * limit, width), bottom))
  if (background < medianPillow(edge) + 48) return 0

  // 把黑条缩放留下的暗像素也算进去，直到第一段稳定的干净列
  const threshold = background - Math.max(10, Math.floor(background / 10))
  let consecutive = 0
  for (let x = 1; x < limit + 2; x++) {
    if (medianPillow(crop(luminance, x, top, x + 1, bottom)) >= threshold) {
      consecutive++
      if (consecutive === 2) return x - 1
    } else consecutive = 0
  }
  return 0
}

interface RGB { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }

/** Pillow ROTATE_90：逆时针转 90 度。 */
function rotate90(image: RGB): RGB {
  const { data, width, height } = image
  const out = new Uint8ClampedArray(data.length)
  // 新图宽 = 原高，新坐标 (x', y') 来自原坐标 (width - 1 - y', x')
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < height; x++) {
      const s = (x * width + (width - 1 - y)) * 4, d = (y * height + x) * 4
      out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = 255
    }
  }
  return { data: out, width: height, height: width }
}

/** make_boards.remove_edge_bars：四个方向各查一次，黑条用紧邻的干净列原位盖住，几何不变。 */
export function removeEdgeBars(image: RGB): RGB {
  let current = image
  for (let turn = 0; turn < 4; turn++) {
    const margin = blackEdgeWidth(lumaPillow(current.data, current.width, current.height))
    if (margin) {
      const { data, width, height } = current
      for (let y = 0; y < height; y++) {
        const s = (y * width + margin) * 4
        for (let x = 0; x < margin; x++) data.copyWithin((y * width + x) * 4, s, s + 4)
      }
    }
    current = rotate90(current)
  }
  return current
}

/** 由九张姿态 PNG 生成回正首图（按方位排）和尾图（九格都是正视）。 */
export async function makeBoards(poses: Record<string, Blob>, tileWidth = 480): Promise<{ first: Blob; last: Blob }> {
  const images: Record<string, RGB> = {}
  for (const direction of COMPASS) {
    const blob = poses[direction]
    if (!blob) throw new Error(`缺少 ${direction}.png`)
    const image = await readImage(blob)
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255 // convert('RGB')：丢掉透明度
    images[direction] = image
  }
  const [width, height] = [images.center.width, images.center.height]
  for (const direction of COMPASS) {
    if (images[direction].width !== width || images[direction].height !== height) throw new Error(`${direction} 与正视帧的画幅不同`)
  }
  const tileHeight = Math.max(1, roundHalfEven((tileWidth * height) / width))
  const sources: Record<string, OffscreenCanvas> = {}
  for (const direction of COMPASS) {
    const cleaned = removeEdgeBars(images[direction])
    const { canvas, ctx } = canvas2d(width, height)
    ctx.putImageData(new ImageData(cleaned.data, width, height), 0, 0)
    sources[direction] = canvas
  }
  const board = async (order: readonly string[]) => {
    const { canvas, ctx } = canvas2d(tileWidth * 3, tileHeight * 3)
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    order.forEach((direction, i) => ctx.drawImage(sources[direction], (i % 3) * tileWidth, Math.floor(i / 3) * tileHeight, tileWidth, tileHeight))
    return toPNG(canvas)
  }
  return { first: await board(COMPASS), last: await board(Array(9).fill('center')) }
}
