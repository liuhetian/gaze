// Farneback 稠密光流，按 OpenCV optflowgf.cpp 的 CPU 实现逐函数移植（方框窗口，不用初始光流）。
// studio_frames.py 用它算相邻帧头部区域的动作量：calcOpticalFlowFarneback(prev, next, None, .5, 3, 15, 3, 5, 1.2, 0)
import { gaussianBlur, resize, roundHalfEven, type Plane } from './image'

export interface FarnebackOptions { pyrScale: number; levels: number; winSize: number; iterations: number; polyN: number; polySigma: number }
export const STUDIO_FLOW: FarnebackOptions = { pyrScale: 0.5, levels: 3, winSize: 15, iterations: 3, polyN: 5, polySigma: 1.2 }

/** 光流场：每个像素 (dx, dy) 交错存放。 */
export interface Flow { data: Float32Array; width: number; height: number }

function prepareGaussian(n: number, sigma: number) {
  if (sigma < 1.1920929e-7) sigma = n * 0.3
  const g = new Float32Array(2 * n + 1), xg = new Float32Array(2 * n + 1), xxg = new Float32Array(2 * n + 1)
  let s = 0
  for (let x = -n; x <= n; x++) { g[x + n] = Math.exp((-x * x) / (2 * sigma * sigma)); s += g[x + n] }
  s = 1 / s
  for (let x = -n; x <= n; x++) {
    g[x + n] = g[x + n] * s
    xg[x + n] = x * g[x + n]
    xxg[x + n] = x * x * g[x + n]
  }
  const G = Array.from({ length: 6 }, () => new Float64Array(6))
  for (let y = -n; y <= n; y++) {
    for (let x = -n; x <= n; x++) {
      const w = g[y + n] * g[x + n]
      G[0][0] += w
      G[1][1] += w * x * x
      G[3][3] += w * x * x * x * x
      G[5][5] += w * x * x * y * y
    }
  }
  G[2][2] = G[0][3] = G[0][4] = G[3][0] = G[4][0] = G[1][1]
  G[4][4] = G[3][3]
  G[3][4] = G[4][3] = G[5][5]
  const inv = invert(G)
  return { g, xg, xxg, ig11: inv[1][1], ig03: inv[0][3], ig33: inv[3][3], ig55: inv[5][5] }
}

/** 小矩阵求逆（高斯-约当，部分主元）。 */
export function invert(matrix: ArrayLike<number>[]): Float64Array[] {
  const n = matrix.length
  const a = Array.from({ length: n }, (_, i) => {
    const row = new Float64Array(2 * n)
    for (let j = 0; j < n; j++) row[j] = matrix[i][j]
    row[n + i] = 1
    return row
  })
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r
    ;[a[col], a[pivot]] = [a[pivot], a[col]]
    const p = a[col][col]
    if (p === 0) throw new Error('矩阵不可逆')
    for (let j = 0; j < 2 * n; j++) a[col][j] /= p
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const f = a[r][col]
      if (f) for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[col][j]
    }
  }
  return a.map(row => row.slice(n))
}

/** 每个像素邻域的二次多项式展开系数，5 通道（r2..r6，r1 不存）。 */
function polyExp(src: Plane<Float32Array>, n: number, sigma: number): Float32Array {
  const { data, width, height } = src
  const { g, xg, xxg, ig11, ig03, ig33, ig55 } = prepareGaussian(n, sigma)
  const dst = new Float32Array(width * height * 5)
  const row = new Float32Array((width + n * 2) * 3)
  const base = n * 3
  for (let y = 0; y < height; y++) {
    const s0 = y * width
    for (let x = 0; x < width; x++) {
      row[base + x * 3] = data[s0 + x] * g[n]
      row[base + x * 3 + 1] = row[base + x * 3 + 2] = 0
    }
    for (let k = 1; k <= n; k++) {
      const g0 = g[n + k], g1 = xg[n + k], g2 = xxg[n + k]
      const r0 = Math.max(y - k, 0) * width, r1 = Math.min(y + k, height - 1) * width
      for (let x = 0; x < width; x++) {
        const p = data[r0 + x] + data[r1 + x]
        row[base + x * 3] += g0 * p
        row[base + x * 3 + 1] += g1 * (data[r1 + x] - data[r0 + x])
        row[base + x * 3 + 2] += g2 * p
      }
    }
    for (let x = 0; x < n * 3; x++) {
      row[base - 1 - x] = row[base + 2 - x]
      row[base + width * 3 + x] = row[base + width * 3 + x - 3]
    }
    for (let x = 0; x < width; x++) {
      let g0 = g[n]
      const c = base + x * 3
      let b1 = row[c] * g0, b2 = 0, b3 = row[c + 1] * g0, b4 = 0, b5 = row[c + 2] * g0, b6 = 0
      for (let k = 1; k <= n; k++) {
        const right = c + k * 3, left = c - k * 3
        const tg = row[right] + row[left]
        g0 = g[n + k]
        b1 += tg * g0
        b4 += tg * xxg[n + k]
        b2 += (row[right] - row[left]) * xg[n + k]
        b3 += (row[right + 1] + row[left + 1]) * g0
        b6 += (row[right + 1] - row[left + 1]) * xg[n + k]
        b5 += (row[right + 2] + row[left + 2]) * g0
      }
      const d = (y * width + x) * 5
      dst[d + 1] = b2 * ig11
      dst[d] = b3 * ig11
      dst[d + 3] = b1 * ig03 + b4 * ig33
      dst[d + 2] = b1 * ig03 + b5 * ig33
      dst[d + 4] = b6 * ig55
    }
  }
  return dst
}

const BORDER = [0.14, 0.14, 0.4472, 0.4472, 0.4472]

function updateMatrices(R0: Float32Array, R1: Float32Array, flow: Float32Array, M: Float32Array, width: number, height: number) {
  const step = width * 5
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const f = (y * width + x) * 2
      const dx = flow[f], dy = flow[f + 1]
      let fx = x + dx, fy = y + dy
      const x1 = Math.floor(fx), y1 = Math.floor(fy)
      fx -= x1; fy -= y1
      const r0 = (y * width + x) * 5
      let r2, r3, r4, r5, r6
      if (x1 >= 0 && x1 < width - 1 && y1 >= 0 && y1 < height - 1) {
        const p = y1 * step + x1 * 5
        const a00 = (1 - fx) * (1 - fy), a01 = fx * (1 - fy), a10 = (1 - fx) * fy, a11 = fx * fy
        r2 = a00 * R1[p] + a01 * R1[p + 5] + a10 * R1[p + step] + a11 * R1[p + step + 5]
        r3 = a00 * R1[p + 1] + a01 * R1[p + 6] + a10 * R1[p + step + 1] + a11 * R1[p + step + 6]
        r4 = a00 * R1[p + 2] + a01 * R1[p + 7] + a10 * R1[p + step + 2] + a11 * R1[p + step + 7]
        r5 = a00 * R1[p + 3] + a01 * R1[p + 8] + a10 * R1[p + step + 3] + a11 * R1[p + step + 8]
        r6 = a00 * R1[p + 4] + a01 * R1[p + 9] + a10 * R1[p + step + 4] + a11 * R1[p + step + 9]
        r4 = (R0[r0 + 2] + r4) * 0.5
        r5 = (R0[r0 + 3] + r5) * 0.5
        r6 = (R0[r0 + 4] + r6) * 0.25
      } else {
        r2 = r3 = 0
        r4 = R0[r0 + 2]
        r5 = R0[r0 + 3]
        r6 = R0[r0 + 4] * 0.5
      }
      r2 = (R0[r0] - r2) * 0.5
      r3 = (R0[r0 + 1] - r3) * 0.5
      r2 += r4 * dy + r6 * dx
      r3 += r6 * dy + r5 * dx
      if (x < 5 || x >= width - 5 || y < 5 || y >= height - 5) {
        const scale = (x < 5 ? BORDER[x] : 1) * (x >= width - 5 ? BORDER[width - x - 1] : 1)
          * (y < 5 ? BORDER[y] : 1) * (y >= height - 5 ? BORDER[height - y - 1] : 1)
        r2 *= scale; r3 *= scale; r4 *= scale; r5 *= scale; r6 *= scale
      }
      M[r0] = r4 * r4 + r6 * r6
      M[r0 + 1] = (r4 + r5) * r6
      M[r0 + 2] = r5 * r5 + r6 * r6
      M[r0 + 3] = r4 * r2 + r6 * r3
      M[r0 + 4] = r6 * r2 + r5 * r3
    }
  }
}

/** 方框窗口平滑 M，解出光流；OpenCV 里分条带边算边更新 M，被更新的行之后不再读取，等价于算完整幅再更新。 */
function updateFlowBlur(R0: Float32Array, R1: Float32Array, flow: Float32Array, M: Float32Array, width: number, height: number, block: number, updateAfter: boolean) {
  const m = block >> 1
  const scale = 1 / (block * block)
  const pad = (m + 1) * 5
  const vsum = new Float64Array((width + m * 2 + 2) * 5)
  for (let x = 0; x < width * 5; x++) vsum[pad + x] = M[x] * (m + 2)
  for (let y = 1; y < m; y++) {
    const r = Math.min(y, height - 1) * width * 5
    for (let x = 0; x < width * 5; x++) vsum[pad + x] += M[r + x]
  }
  for (let y = 0; y < height; y++) {
    const s0 = Math.max(y - m - 1, 0) * width * 5, s1 = Math.min(y + m, height - 1) * width * 5
    for (let x = 0; x < width * 5; x++) vsum[pad + x] += M[s1 + x] - M[s0 + x]
    for (let x = 0; x < (m + 1) * 5; x++) {
      vsum[pad - 1 - x] = vsum[pad + 4 - x]
      vsum[pad + width * 5 + x] = vsum[pad + width * 5 + x - 5]
    }
    let g11 = vsum[pad] * (m + 2), g12 = vsum[pad + 1] * (m + 2), g22 = vsum[pad + 2] * (m + 2)
    let h1 = vsum[pad + 3] * (m + 2), h2 = vsum[pad + 4] * (m + 2)
    for (let x = 1; x < m; x++) {
      g11 += vsum[pad + x * 5]; g12 += vsum[pad + x * 5 + 1]; g22 += vsum[pad + x * 5 + 2]
      h1 += vsum[pad + x * 5 + 3]; h2 += vsum[pad + x * 5 + 4]
    }
    for (let x = 0; x < width; x++) {
      const add = pad + (x + m) * 5, sub = pad + (x - m) * 5 - 5
      g11 += vsum[add] - vsum[sub]
      g12 += vsum[add + 1] - vsum[sub + 1]
      g22 += vsum[add + 2] - vsum[sub + 2]
      h1 += vsum[add + 3] - vsum[sub + 3]
      h2 += vsum[add + 4] - vsum[sub + 4]
      const a = g11 * scale, b = g12 * scale, c = g22 * scale, p = h1 * scale, q = h2 * scale
      const idet = 1 / (a * c - b * b + 1e-3)
      const f = (y * width + x) * 2
      flow[f] = (a * q - b * p) * idet
      flow[f + 1] = (c * p - b * q) * idet
    }
  }
  if (updateAfter) updateMatrices(R0, R1, flow, M, width, height)
}

/** 金字塔层数：缩到短于 32 像素就不再往下（OpenCV 的 min_size）。 */
function levelCount(cols: number, rows: number, options: FarnebackOptions) {
  let levels = 0
  for (let k = 0, scale = 1; k < options.levels; k++) {
    scale *= options.pyrScale
    if (cols * scale < 32 || rows * scale < 32) break
    levels = k + 1
  }
  return levels
}

/** 一张图在各层的多项式展开，从最粗一层到原尺寸。只取决于这张图，相邻帧对之间可以复用。 */
export interface Pyramid { levels: { width: number; height: number; R: Float32Array }[] }

export function pyramid(image: Plane<Uint8Array>, options: FarnebackOptions = STUDIO_FLOW): Pyramid {
  const { width: cols, height: rows } = image
  const source = { data: Float32Array.from(image.data), width: cols, height: rows }
  const levels: Pyramid['levels'] = []
  for (let k = levelCount(cols, rows, options); k >= 0; k--) {
    let scale = 1
    for (let i = 0; i < k; i++) scale *= options.pyrScale
    const sigma = (1 / scale - 1) * 0.5
    const smooth = Math.max(roundHalfEven(sigma * 5) | 1, 3)
    const width = roundHalfEven(cols * scale), height = roundHalfEven(rows * scale)
    const blurred = gaussianBlur(source, smooth, sigma)
    const scaled = { data: resize(blurred.data, cols, rows, 1, width, height, 'linear'), width, height }
    levels.push({ width, height, R: polyExp(scaled, options.polyN, options.polySigma) })
  }
  return { levels }
}

/** 由两张图的金字塔求光流（calcOpticalFlowFarneback 的主循环）。 */
export function flowBetween(a: Pyramid, b: Pyramid, options: FarnebackOptions = STUDIO_FLOW): Flow {
  let previous: Flow | null = null
  let flow: Flow = { data: new Float32Array(0), width: 0, height: 0 }
  a.levels.forEach(({ width, height, R: R0 }, level) => {
    const R1 = b.levels[level].R
    if (previous) {
      const data = resize(previous.data, previous.width, previous.height, 2, width, height, 'linear')
      for (let i = 0; i < data.length; i++) data[i] *= 1 / options.pyrScale
      flow = { data, width, height }
    } else {
      flow = { data: new Float32Array(width * height * 2), width, height }
    }
    const M = new Float32Array(width * height * 5)
    updateMatrices(R0, R1, flow.data, M, width, height)
    for (let i = 0; i < options.iterations; i++) {
      updateFlowBlur(R0, R1, flow.data, M, width, height, options.winSize, i < options.iterations - 1)
    }
    previous = flow
  })
  return flow
}

/** calcOpticalFlowFarneback(prev, next, None, ...)，输入为 8 位灰度。 */
export function farneback(prev: Plane<Uint8Array>, next: Plane<Uint8Array>, options: FarnebackOptions = STUDIO_FLOW): Flow {
  return flowBetween(pyramid(prev, options), pyramid(next, options), options)
}
