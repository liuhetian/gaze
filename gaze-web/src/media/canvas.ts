// 主线程和 Worker 共用的 canvas 小工具。

export function canvas2d(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('浏览器不支持 OffscreenCanvas 2D')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx }
}

/** 读出图片的原始 RGBA（不预乘、不做色彩空间转换），透明度保持原值。 */
export async function readImage(blob: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const { width, height } = bitmap
  const { ctx } = canvas2d(width, height)
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close() // 关闭后 width、height 变成 0，要先取出来
  return ctx.getImageData(0, 0, width, height)
}

export function toPNG(canvas: OffscreenCanvas) {
  return canvas.convertToBlob({ type: 'image/png' })
}

/**
 * 把颜色文字规范成 #rrggbb，等价于 make_framing.rgb_color：支持 #RGB、#RRGGBB 和英文颜色名，不允许透明度。
 */
export function rgbColor(text: string): string {
  const value = text.trim()
  const { ctx } = canvas2d(1, 1)
  // 先放两个不同的值，确认浏览器真的接受了这个颜色
  const accepted = ['#000001', '#000002'].some(sentinel => {
    ctx.fillStyle = sentinel
    ctx.fillStyle = value
    return ctx.fillStyle !== sentinel
  })
  if (!value || !accepted) throw new Error(`无效颜色 '${value}'，可使用 #RRGGBB 或英文颜色名`)
  const normalized = String(ctx.fillStyle)
  if (!/^#[0-9a-f]{6}$/i.test(normalized)) throw new Error('请使用不含透明度的 RGB 颜色')
  return normalized.toLowerCase()
}
