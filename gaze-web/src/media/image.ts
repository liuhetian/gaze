// 图像基础运算：灰度、缩放、高斯模糊、中位数。尽量按 OpenCV / Pillow 的定义实现，
// 让 TS 版的结果和 Python 脚本对得上。都是纯函数，单通道图用 (data, width, height) 表示。

/** 单通道图。data 长度 = width * height。 */
export interface Plane<T extends Float32Array | Uint8Array = Float32Array | Uint8Array> {
  data: T
  width: number
  height: number
}

/** Python 3 的 round()：四舍六入五成双。cv2 的 cvRound 也是这样。 */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value)
  const diff = value - floor
  if (diff > 0.5) return floor + 1
  if (diff < 0.5) return floor
  return floor % 2 === 0 ? floor : floor + 1
}

/** cv2.cvtColor(..., COLOR_RGB2GRAY) 的定点算法。rgba 是 4 通道（canvas 的 ImageData）。 */
export function grayFromRGBA(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Plane<Uint8Array> {
  const out = new Uint8Array(width * height)
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = (rgba[j] * 4899 + rgba[j + 1] * 9617 + rgba[j + 2] * 1868 + 8192) >> 14
  }
  return { data: out, width, height }
}

/** Pillow 的 convert('L')：L = R * 299/1000 + G * 587/1000 + B * 114/1000（定点，四舍五入）。 */
export function lumaPillow(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Plane<Uint8Array> {
  const out = new Uint8Array(width * height)
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = (rgba[j] * 19595 + rgba[j + 1] * 38470 + rgba[j + 2] * 7471 + 0x8000) >> 16
  }
  return { data: out, width, height }
}

// ---------- 缩放 ----------

type Tab = { index: Int32Array; weight: Float64Array; start: Int32Array }

/** cv2 INTER_AREA 的一维权重表（computeResizeAreaTab）。 */
function areaTab(source: number, target: number): Tab {
  const scale = source / target
  const index: number[] = [], weight: number[] = [], start: number[] = []
  for (let d = 0; d < target; d++) {
    start.push(index.length)
    const fsx1 = d * scale, fsx2 = fsx1 + scale
    const cell = Math.min(scale, source - fsx1)
    let sx1 = Math.ceil(fsx1)
    let sx2 = Math.floor(fsx2)
    sx2 = Math.min(sx2, source - 1)
    sx1 = Math.min(sx1, sx2)
    if (sx1 - fsx1 > 1e-3) { index.push(sx1 - 1); weight.push((sx1 - fsx1) / cell) }
    for (let s = sx1; s < sx2; s++) { index.push(s); weight.push(1 / cell) }
    if (fsx2 - sx2 > 1e-3) { index.push(sx2); weight.push(Math.min(Math.min(fsx2 - sx2, 1), cell) / cell) }
  }
  start.push(index.length)
  return { index: Int32Array.from(index), weight: Float64Array.from(weight), start: Int32Array.from(start) }
}

/** cv2 INTER_LINEAR 的一维权重表（像素中心对齐，越界夹到边上）。 */
function linearTab(source: number, target: number): Tab {
  const scale = source / target
  const index: number[] = [], weight: number[] = [], start: number[] = []
  for (let d = 0; d < target; d++) {
    start.push(index.length)
    let f = (d + 0.5) * scale - 0.5
    let s = Math.floor(f)
    f -= s
    if (s < 0) { s = 0; f = 0 }
    if (s >= source - 1) { s = source - 1; f = 0 }
    index.push(s); weight.push(1 - f)
    if (f > 0) { index.push(s + 1); weight.push(f) }
  }
  start.push(index.length)
  return { index: Int32Array.from(index), weight: Float64Array.from(weight), start: Int32Array.from(start) }
}

/** cv2 INTER_CUBIC 的一维权重表（A = -0.75，越界夹到边上）。 */
function cubicTab(source: number, target: number): Tab {
  const scale = source / target
  const A = -0.75
  const index: number[] = [], weight: number[] = [], start: number[] = []
  for (let d = 0; d < target; d++) {
    start.push(index.length)
    const f0 = (d + 0.5) * scale - 0.5
    const s = Math.floor(f0)
    const x = f0 - s
    const w = [
      ((A * (x + 1) - 5 * A) * (x + 1) + 8 * A) * (x + 1) - 4 * A,
      ((A + 2) * x - (A + 3)) * x * x + 1,
      ((A + 2) * (1 - x) - (A + 3)) * (1 - x) * (1 - x) + 1,
      0,
    ]
    w[3] = 1 - w[0] - w[1] - w[2]
    for (let k = 0; k < 4; k++) {
      index.push(Math.min(source - 1, Math.max(0, s - 1 + k)))
      weight.push(w[k])
    }
  }
  start.push(index.length)
  return { index: Int32Array.from(index), weight: Float64Array.from(weight), start: Int32Array.from(start) }
}

/** 可分离缩放，channels 个交错通道。uint8 输入按 cv2 取整并截断到 0..255，float 输入原样输出。 */
function separable<T extends Float32Array | Uint8Array | Uint8ClampedArray>(
  src: T, width: number, height: number, channels: number, tw: number, th: number, tx: Tab, ty: Tab,
): T {
  const temp = new Float64Array(tw * height * channels)
  for (let y = 0; y < height; y++) {
    const row = y * width * channels
    for (let x = 0; x < tw; x++) {
      for (let c = 0; c < channels; c++) {
        let sum = 0
        for (let k = tx.start[x]; k < tx.start[x + 1]; k++) sum += src[row + tx.index[k] * channels + c] * tx.weight[k]
        temp[(y * tw + x) * channels + c] = sum
      }
    }
  }
  const integer = !(src instanceof Float32Array)
  const out = new (src.constructor as { new(length: number): T })(tw * th * channels)
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      for (let c = 0; c < channels; c++) {
        let sum = 0
        for (let k = ty.start[y]; k < ty.start[y + 1]; k++) sum += temp[(ty.index[k] * tw + x) * channels + c] * ty.weight[k]
        out[(y * tw + x) * channels + c] = integer ? Math.min(255, Math.max(0, roundHalfEven(sum))) : sum
      }
    }
  }
  return out
}

export type Interpolation = 'area' | 'linear' | 'cubic'

export function resize<T extends Float32Array | Uint8Array | Uint8ClampedArray>(
  src: T, width: number, height: number, channels: number, tw: number, th: number, method: Interpolation,
): T {
  if (tw === width && th === height) return src.slice() as T
  const make = method === 'area' ? areaTab : method === 'linear' ? linearTab : cubicTab
  // cv2 缩小正好一半时 INTER_LINEAR 走 INTER_AREA，两者结果相同（2×2 平均）
  return separable(src, width, height, channels, tw, th, make(width, tw), make(height, th))
}

/** pack_atlas.resize：缩小用 INTER_AREA，否则用 INTER_CUBIC。 */
export function resizeLikePack<T extends Uint8Array | Uint8ClampedArray>(src: T, width: number, height: number, channels: number, tw: number, th: number): T {
  return resize(src, width, height, channels, tw, th, tw <= width && th <= height ? 'area' : 'cubic')
}

// ---------- 高斯模糊 ----------

const SMALL_GAUSSIAN: Record<number, number[]> = {
  1: [1],
  3: [0.25, 0.5, 0.25],
  5: [0.0625, 0.25, 0.375, 0.25, 0.0625],
  7: [0.03125, 0.109375, 0.21875, 0.28125, 0.21875, 0.109375, 0.03125],
}

/** cv2.getGaussianKernel：sigma ≤ 0 且核不大于 7 时用固定表。 */
export function gaussianKernel(size: number, sigma: number): Float64Array {
  if (sigma <= 0 && SMALL_GAUSSIAN[size]) return Float64Array.from(SMALL_GAUSSIAN[size])
  const s = sigma > 0 ? sigma : ((size - 1) * 0.5 - 1) * 0.3 + 0.8
  const kernel = new Float64Array(size)
  let sum = 0
  for (let i = 0; i < size; i++) {
    const x = i - (size - 1) / 2
    kernel[i] = Math.exp(-(x * x) / (2 * s * s))
    sum += kernel[i]
  }
  for (let i = 0; i < size; i++) kernel[i] /= sum
  return kernel
}

/** cv2.GaussianBlur 的核尺寸：ksize 给 0 时按 sigma 推算（8 位图 ×3，浮点图 ×4）。 */
export function gaussianSize(sigma: number, integer: boolean) {
  return (roundHalfEven(sigma * (integer ? 3 : 4) * 2 + 1)) | 1
}

/** BORDER_REFLECT_101：…3 2 1 | 0 1 2 3 … */
function reflect101(i: number, n: number) {
  if (n === 1) return 0
  while (i < 0 || i >= n) i = i < 0 ? -i : 2 * n - 2 - i
  return i
}

/** 可分离卷积，边界 BORDER_REFLECT_101。uint8 输入输出四舍五入后的 uint8。 */
export function sepFilter<T extends Float32Array | Uint8Array>(plane: Plane<T>, kx: ArrayLike<number>, ky: ArrayLike<number>): Plane<T> {
  const { data, width, height } = plane
  const rx = (kx.length - 1) >> 1, ry = (ky.length - 1) >> 1
  const temp = new Float64Array(width * height)
  const xs = new Int32Array(width + 2 * rx)
  for (let i = 0; i < xs.length; i++) xs[i] = reflect101(i - rx, width)
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      let sum = 0
      for (let k = 0; k < kx.length; k++) sum += data[row + xs[x + k]] * kx[k]
      temp[row + x] = sum
    }
  }
  const integer = data instanceof Uint8Array
  const out = (integer ? new Uint8Array(width * height) : new Float32Array(width * height)) as T
  const ys = new Int32Array(height + 2 * ry)
  for (let i = 0; i < ys.length; i++) ys[i] = reflect101(i - ry, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0
      for (let k = 0; k < ky.length; k++) sum += temp[ys[y + k] * width + x] * ky[k]
      out[y * width + x] = integer ? Math.min(255, Math.max(0, roundHalfEven(sum))) : sum
    }
  }
  return { data: out, width, height }
}

export function gaussianBlur<T extends Float32Array | Uint8Array>(plane: Plane<T>, size: number, sigma: number): Plane<T> {
  const kernel = gaussianKernel(size, sigma)
  return sepFilter(plane, kernel, kernel)
}

export function toFloat(plane: Plane): Plane<Float32Array> {
  return { data: Float32Array.from(plane.data), width: plane.width, height: plane.height }
}

// ---------- 统计 ----------

/** numpy.median：偶数个时取中间两个的平均。values 不会被修改。 */
export function median(values: ArrayLike<number>): number {
  const sorted = Float64Array.from(values).sort()
  const n = sorted.length
  if (!n) return NaN
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2
}

/** 0..255 整数的中位数（numpy 定义），用直方图算，适合大块像素。 */
export function medianOfBytes(values: ArrayLike<number>): number {
  const histogram = new Uint32Array(256)
  for (let i = 0; i < values.length; i++) histogram[values[i]]++
  const n = values.length
  const nth = (k: number) => {
    let seen = 0
    for (let v = 0; v < 256; v++) { seen += histogram[v]; if (seen > k) return v }
    return 255
  }
  return n % 2 ? nth((n - 1) / 2) : (nth(n / 2 - 1) + nth(n / 2)) / 2
}

/** Pillow ImageStat 的 median：累计数第一次超过总数一半（整除）时的灰度值。 */
export function medianPillow(values: ArrayLike<number>): number {
  const histogram = new Uint32Array(256)
  for (let i = 0; i < values.length; i++) histogram[values[i]]++
  const half = Math.floor(values.length / 2)
  let seen = 0
  for (let v = 0; v < 256; v++) { seen += histogram[v]; if (seen > half) return v }
  return 255
}
