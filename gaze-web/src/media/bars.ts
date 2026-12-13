// 视频四周的黑边、白边：找内容范围（pack_atlas.content_box），判断裁掉还是原位补色（pack_atlas.bar_mode）。
import { EccError, findTransformECC } from './ecc'
import { gaussianBlur, gaussianSize, grayFromRGBA, medianOfBytes, resizeLikePack, roundHalfEven, toFloat, type Plane } from './image'

export type Box = [number, number, number, number]
export type BarMode = 'crop' | 'fill'

/** RGBA 图（canvas ImageData 的数据）。 */
export interface RGBA { data: Uint8ClampedArray; width: number; height: number }

/** 去掉四周黑边、白边后的内容范围 (x0, y0, x1, y1)。grays 是沿时间均匀取的几帧灰度图。 */
export function contentBox(grays: Plane<Uint8Array>[]): Box {
  const { width, height } = grays[0]
  // 逐像素取中位数（帧数为奇数时是整数，偶数时取平均）
  const n = grays.length
  const med = new Float64Array(width * height)
  const values = new Float64Array(n)
  for (let p = 0; p < med.length; p++) {
    for (let k = 0; k < n; k++) values[k] = grays[k].data[p]
    values.sort()
    med[p] = n % 2 ? values[(n - 1) / 2] : (values[n / 2 - 1] + values[n / 2]) / 2
  }
  // lines(i, j)：第 i 条线（从最外侧往内）上的第 j 个像素
  const side = (count: number, length: number, at: (i: number, j: number) => number) => {
    const skip = Math.floor(length / 20)
    const from = skip, to = length - skip
    const span = to - from
    const limit = Math.max(2, Math.min(32, Math.floor(count / 40)))
    const block: number[] = []
    for (let i = limit; i < Math.min(2 * limit, count); i++) for (let j = from; j < to; j++) block.push(at(i, j))
    const interior = medianFloat(block)
    let found = 0
    for (let i = 0; i < limit; i++) {
      let dark = 0, bright = 0
      for (let j = from; j < to; j++) {
        const v = at(i, j)
        if (v < 40) dark++
        if (v > 245) bright++
      }
      if ((dark / span > 0.85 && interior > 80) || (bright / span > 0.85 && interior < 225)) found = i + 1
    }
    // 过渡色：整条线上绝大多数像素都比往内三条的同位置像素同向偏暗或偏亮
    for (let t = 0; t < 3; t++) {
      if (found + 3 >= count) break
      let up = 0, down = 0
      for (let j = from; j < to; j++) {
        const shift = at(found + 3, j) - at(found, j)
        if (shift > 8) up++
        if (shift < -8) down++
      }
      if (Math.max(up, down) / span > 0.85) found++
      else break
    }
    return found
  }
  const left = side(width, height, (i, j) => med[j * width + i])
  const right = side(width, height, (i, j) => med[j * width + (width - 1 - i)])
  const top = side(height, width, (i, j) => med[i * width + j])
  const bottom = side(height, width, (i, j) => med[(height - 1 - i) * width + j])
  return [left, top, width - right, height - bottom]
}

function medianFloat(values: number[]) {
  // 中位数取自逐像素中位数，帧数为奇数时都是整数，可以用直方图
  if (values.every(Number.isInteger)) return medianOfBytes(values)
  const sorted = Float64Array.from(values).sort()
  const n = sorted.length
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2
}

/** pack_atlas.remove_bars：crop 只留内容区域；fill 用紧邻的像素原位盖住边条（copyMakeBorder 的 REPLICATE）。 */
export function removeBars(frame: RGBA, box: Box, mode: BarMode): RGBA {
  const [x0, y0, x1, y1] = box
  const { data, width, height } = frame
  if (mode === 'crop') {
    const w = x1 - x0, h = y1 - y0
    const out = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) out.set(data.subarray(((y + y0) * width + x0) * 4, ((y + y0) * width + x1) * 4), y * w * 4)
    return { data: out, width: w, height: h }
  }
  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(y1 - 1, Math.max(y0, y))
    for (let x = 0; x < width; x++) {
      const sx = Math.min(x1 - 1, Math.max(x0, x))
      const s = (sy * width + sx) * 4, d = (y * width + x) * 4
      out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3]
    }
  }
  return { data: out, width, height }
}

function resizeRGBA(image: RGBA, width: number, height: number): RGBA {
  return { data: resizeLikePack(image.data, image.width, image.height, 4, width, height), width, height }
}

/** pack_atlas.corner_offset：整幅仿射配准后四角偏了多少像素，配准不可靠时返回 null。 */
export function cornerOffset(reference: RGBA, image: RGBA): number | null {
  const smooth = (picture: RGBA) => {
    const gray = grayFromRGBA(picture.data, picture.width, picture.height)
    return toFloat(gaussianBlur(gray, gaussianSize(1.5, true), 1.5))
  }
  let result
  try {
    result = findTransformECC(smooth(reference), smooth(image), 300, 1e-7, 5)
  } catch (error) {
    if (error instanceof EccError) return null
    throw error
  }
  if (result.rho < 0.9) return null
  const { width, height } = reference
  const m = result.map
  let worst = 0
  for (const [x, y] of [[0, 0], [width, 0], [0, height], [width, height]]) {
    worst = Math.max(worst, Math.abs(m[0] * x + m[1] * y + m[2] - x), Math.abs(m[3] * x + m[4] * y + m[5] - y))
  }
  return worst
}

/** pack_atlas.bar_mode：对照没有边条的参考图（平视图），返回该用的去法和两种去法各自的四角偏移。 */
export function barMode(frame: RGBA, box: Box, reference: RGBA): { mode: BarMode; offsets: Partial<Record<BarMode, number>> } {
  const { width, height } = frame
  if (box[0] === 0 && box[1] === 0 && box[2] === width && box[3] === height) return { mode: 'crop', offsets: {} }
  const scale = Math.min(1, 960 / width)
  const size: [number, number] = [roundHalfEven(width * scale), roundHalfEven(height * scale)]
  const target = resizeRGBA(reference, ...size)
  const offsets: Partial<Record<BarMode, number>> = {}
  for (const mode of ['crop', 'fill'] as const) {
    const offset = cornerOffset(target, resizeRGBA(removeBars(frame, box, mode), ...size))
    if (offset !== null) offsets[mode] = Math.round((offset / scale) * 100) / 100
  }
  const modes = Object.keys(offsets) as BarMode[]
  const mode = modes.length ? modes.reduce((best, item) => (offsets[item]! < offsets[best]! ? item : best)) : 'crop'
  return { mode, offsets }
}
