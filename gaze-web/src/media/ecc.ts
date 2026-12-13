// 仿射 ECC 配准，按 OpenCV ecc.cpp 的 findTransformECC（MOTION_AFFINE、无掩码）移植。
// pack_atlas.corner_offset 用它判断视频边条该裁掉还是原位补色。
import { gaussianBlur, sepFilter, type Plane } from './image'
import { invert } from './farneback'

export class EccError extends Error {}

/** 2×3 仿射矩阵，行优先 [m00, m01, m02, m10, m11, m12]；把模板坐标映射到输入图坐标。 */
export type Affine = Float64Array

/** 双线性采样，越界补 0（warpAffine 的 BORDER_CONSTANT）。 */
function warp(src: Float32Array, sw: number, sh: number, map: Affine, out: Float32Array, tw: number, th: number) {
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const u = map[0] * x + map[1] * y + map[2]
      const v = map[3] * x + map[4] * y + map[5]
      const x0 = Math.floor(u), y0 = Math.floor(v)
      const fx = u - x0, fy = v - y0
      const at = (xx: number, yy: number) => (xx >= 0 && yy >= 0 && xx < sw && yy < sh ? src[yy * sw + xx] : 0)
      out[y * tw + x] = (1 - fy) * ((1 - fx) * at(x0, y0) + fx * at(x0 + 1, y0)) + fy * ((1 - fx) * at(x0, y0 + 1) + fx * at(x0 + 1, y0 + 1))
    }
  }
}

/**
 * findTransformECC(template, input, eye(2,3), MOTION_AFFINE, (COUNT|EPS, iterations, eps), None, gaussSize)。
 * 返回最终的相关系数和矩阵。不收敛时抛 EccError（对应 cv2.error）。
 */
export function findTransformECC(template: Plane<Float32Array>, input: Plane<Float32Array>, iterations = 300, eps = 1e-7, gaussSize = 5): { rho: number; map: Affine } {
  const ws = template.width, hs = template.height, wd = input.width, hd = input.height
  const map: Affine = Float64Array.from([1, 0, 0, 0, 1, 0])
  const templateFloat = gaussianBlur(template, gaussSize, 0).data
  const imageFloat = gaussianBlur(input, gaussSize, 0)
  const gradX = sepFilter(imageFloat, [-0.5, 0, 0.5], [1]).data
  const gradY = sepFilter(imageFloat, [1], [-0.5, 0, 0.5]).data
  // filter2D 的默认边界是 BORDER_REFLECT_101，sepFilter 一致

  const size = ws * hs
  const imageWarped = new Float32Array(size)
  const gxWarped = new Float32Array(size)
  const gyWarped = new Float32Array(size)
  const mask = new Uint8Array(size)
  const templateZM = new Float32Array(size)

  let rho = -1
  let lastRho = -eps
  for (let i = 1; i <= iterations && Math.abs(rho - lastRho) >= eps; i++) {
    warp(imageFloat.data, wd, hd, map, imageWarped, ws, hs)
    warp(gradX, wd, hd, map, gxWarped, ws, hs)
    warp(gradY, wd, hd, map, gyWarped, ws, hs)
    let count = 0
    for (let y = 0; y < hs; y++) {
      for (let x = 0; x < ws; x++) {
        // 掩码按最近邻取（INTER_NEAREST + WARP_INVERSE_MAP）
        const u = Math.floor(map[0] * x + map[1] * y + map[2] + 0.5)
        const v = Math.floor(map[3] * x + map[4] * y + map[5] + 0.5)
        const inside = u >= 0 && v >= 0 && u < wd && v < hd
        mask[y * ws + x] = inside ? 1 : 0
        if (inside) count++
      }
    }
    if (!count) throw new EccError('图像不重叠')
    let imgSum = 0, imgSq = 0, tmpSum = 0, tmpSq = 0
    for (let p = 0; p < size; p++) {
      if (!mask[p]) continue
      imgSum += imageWarped[p]; imgSq += imageWarped[p] * imageWarped[p]
      tmpSum += templateFloat[p]; tmpSq += templateFloat[p] * templateFloat[p]
    }
    const imgMean = imgSum / count, tmpMean = tmpSum / count
    const imgVar = Math.max(0, imgSq / count - imgMean * imgMean), tmpVar = Math.max(0, tmpSq / count - tmpMean * tmpMean)
    for (let p = 0; p < size; p++) {
      if (mask[p]) {
        imageWarped[p] -= imgMean
        templateZM[p] = templateFloat[p] - tmpMean
      } else templateZM[p] = 0
    }
    const tmpNorm = Math.sqrt(count * tmpVar)
    const imgNorm = Math.sqrt(count * imgVar)

    // 雅可比 6 列：gx·x, gy·x, gx·y, gy·y, gx, gy；同时累计 Hessian 和三个投影
    const H = Array.from({ length: 6 }, () => new Float64Array(6))
    const imageProjection = new Float64Array(6)
    const templateProjection = new Float64Array(6)
    let correlation = 0
    const J = new Float64Array(6)
    for (let y = 0; y < hs; y++) {
      for (let x = 0; x < ws; x++) {
        const p = y * ws + x
        const gx = gxWarped[p], gy = gyWarped[p]
        J[0] = gx * x; J[1] = gy * x; J[2] = gx * y; J[3] = gy * y; J[4] = gx; J[5] = gy
        const iw = imageWarped[p], tz = templateZM[p]
        correlation += tz * iw
        for (let a = 0; a < 6; a++) {
          const ja = J[a]
          if (ja === 0) continue
          imageProjection[a] += ja * iw
          templateProjection[a] += ja * tz
          const row = H[a]
          for (let b = a; b < 6; b++) row[b] += ja * J[b]
        }
      }
    }
    for (let a = 0; a < 6; a++) for (let b = 0; b < a; b++) H[a][b] = H[b][a]
    let Hinv: Float64Array[]
    try { Hinv = invert(H) } catch { throw new EccError('Hessian 不可逆') }

    lastRho = rho
    rho = correlation / (imgNorm * tmpNorm)
    if (Number.isNaN(rho)) throw new EccError('NaN encountered')

    const projected = new Float64Array(6)
    for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) projected[a] += Hinv[a][b] * imageProjection[b]
    let lambdaN = imgNorm * imgNorm, lambdaD = correlation
    for (let a = 0; a < 6; a++) { lambdaN -= imageProjection[a] * projected[a]; lambdaD -= templateProjection[a] * projected[a] }
    if (lambdaD <= 0) throw new EccError('相关性在变小，图像可能不相关或不重叠')
    const lambda = lambdaN / lambdaD

    // error = lambda * templateZM - imageWarped，投影到雅可比上
    const errorProjection = new Float64Array(6)
    for (let a = 0; a < 6; a++) errorProjection[a] = lambda * templateProjection[a] - imageProjection[a]
    const delta = new Float64Array(6)
    for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) delta[a] += Hinv[a][b] * errorProjection[b]
    map[0] += delta[0]; map[3] += delta[1]; map[1] += delta[2]; map[4] += delta[3]; map[2] += delta[4]; map[5] += delta[5]
  }
  return { rho, map }
}
