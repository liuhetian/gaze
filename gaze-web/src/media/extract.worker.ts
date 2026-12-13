/// <reference lib="webworker" />
// 抽帧 Worker：WebCodecs 解码 + OffscreenCanvas，流程照搬 studio_frames.py。
// 每一帧按 pack_atlas 同样的去边和缩放输出成 JPEG，选帧界面上看到的画面和坐标就是打包后的画面和坐标。
// 帧号是显示顺序的零基序号，和 Python 里 cv2.VideoCapture 顺序读出的序号一致（带 B 帧的视频不走这里，见下）。
import type { FramesMeta } from '../store/types'
import { barMode, contentBox, type BarMode, type Box, type RGBA } from './bars'
import { grayFromRGBA, resize, roundHalfEven, type Plane } from './image'
import { parseMp4, presentationOrder, UnsupportedVideo, type VideoTrack } from './mp4'
import { motionCurve, suggest } from './suggest'

export interface ExtractRequest { file: Blob; clean: boolean; analyze: boolean; reference?: Blob; height: number }
export type ExtractMessage =
  | { type: 'log'; line: string }
  | { type: 'done'; meta: FramesMeta; frames: Blob[] }
  | { type: 'unsupported'; reason: string }
  | { type: 'error'; error: string }

declare const self: DedicatedWorkerGlobalScope
const SMALL_WIDTH = 320
const post = (message: ExtractMessage) => self.postMessage(message)
const log = (line: string) => post({ type: 'log', line })

const micros = (track: VideoTrack, value: number) => Math.round((value * 1e6) / track.timescale)

/** 按解码顺序送入全部样本，按显示顺序回调每一帧（回调里同步用完，之后帧会被关闭）。 */
async function decode(track: VideoTrack, bytes: Uint8Array, onFrame: (frame: VideoFrame, index: number) => void) {
  const expected = presentationOrder(track).map(i => micros(track, track.samples[i].cts))
  let index = 0
  let failure: unknown = null
  const decoder = new VideoDecoder({
    output: frame => {
      try {
        if (failure) return
        if (index >= expected.length) throw new UnsupportedVideo('解码出的帧比样本多')
        if (frame.timestamp !== expected[index]) throw new UnsupportedVideo('解码出的帧和显示顺序对不上')
        if (frame.displayWidth !== frame.visibleRect?.width || frame.displayHeight !== frame.visibleRect?.height) {
          throw new UnsupportedVideo('视频的像素不是正方形')
        }
        onFrame(frame, index++)
      } catch (error) {
        failure ??= error
      } finally {
        frame.close()
      }
    },
    error: error => { failure ??= new UnsupportedVideo(`解码出错：${error.message}`) },
  })
  decoder.configure({ codec: track.codec, description: track.description, codedWidth: track.width, codedHeight: track.height })
  for (const sample of track.samples) {
    if (failure) break
    // 控制排队数量，避免一次把整段视频塞进解码器
    while (decoder.decodeQueueSize > 12 && !failure) {
      await new Promise(resolve => { decoder.addEventListener('dequeue', resolve, { once: true }); setTimeout(resolve, 20) })
    }
    decoder.decode(new EncodedVideoChunk({
      type: sample.key ? 'key' : 'delta',
      timestamp: micros(track, sample.cts),
      duration: micros(track, sample.duration),
      data: bytes.subarray(sample.offset, sample.offset + sample.size),
    }))
  }
  if (!failure) await decoder.flush().catch(error => { failure ??= new UnsupportedVideo(`解码出错：${error.message ?? error}`) })
  if (decoder.state !== 'closed') decoder.close()
  if (failure) throw failure
  if (index !== expected.length) throw new UnsupportedVideo(`只解出 ${index} / ${expected.length} 帧`)
}

function context(canvas: OffscreenCanvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new UnsupportedVideo('浏览器不支持 OffscreenCanvas 2D')
  ctx.imageSmoothingQuality = 'high'
  return ctx
}

async function readReference(blob: Blob): Promise<RGBA> {
  const bitmap = await createImageBitmap(blob)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = context(canvas)
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

/** pack_atlas.sample_frames 取的帧号：沿时间均匀取 5 帧（Python round，五成双）。 */
function sampleNumbers(total: number, count = 5) {
  if (total <= 1) return new Set([0])
  return new Set(Array.from({ length: count }, (_, i) => roundHalfEven((i * (total - 1)) / (count - 1))))
}

async function extract({ file, clean, analyze, reference, height: targetHeight }: ExtractRequest) {
  if (typeof VideoDecoder === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new UnsupportedVideo('浏览器不支持 WebCodecs')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const track = parseMp4(bytes.buffer)
  // 带 B 帧的视频，OpenCV（打包、待机、回正都用它按帧号取帧）读出的帧序和真实显示顺序有出入，
  // 为了帧号和后面几步完全一致，这种视频交给 Python 用同一个 cv2 抽帧
  if (presentationOrder(track).some((sample, i) => sample !== i)) throw new UnsupportedVideo('视频带 B 帧，帧号要和打包用的 OpenCV 一致')
  const config = { codec: track.codec, description: track.description, codedWidth: track.width, codedHeight: track.height }
  const support = await VideoDecoder.isConfigSupported(config)
  if (!support.supported) throw new UnsupportedVideo(`浏览器不能解码 ${track.codec}`)
  const total = track.samples.length

  // ---- 第一遍：取样，找边条 ----
  let width = track.width, height = track.height
  let box: Box = [0, 0, width, height]
  let mode: BarMode = 'crop'
  if (clean) {
    const wanted = sampleNumbers(total)
    const grays: Plane<Uint8Array>[] = []
    let first: RGBA | null = null
    let probe: OffscreenCanvas | null = null
    await decode(track, bytes, (frame, index) => {
      if (!wanted.has(index)) return
      width = frame.displayWidth; height = frame.displayHeight
      probe ??= new OffscreenCanvas(width, height)
      const ctx = context(probe)
      ctx.drawImage(frame, 0, 0)
      const image = ctx.getImageData(0, 0, width, height)
      grays.push(grayFromRGBA(image.data, width, height))
      first ??= image
    })
    box = contentBox(grays)
    const full = box[0] === 0 && box[1] === 0 && box[2] === width && box[3] === height
    if (reference && !full) {
      const original = await readReference(reference)
      const decided = barMode(first!, box, original)
      mode = decided.mode
      const bars = [box[0], box[1], width - box[2], height - box[3]]
      log(`边条（左、上、右、下）${bars.join(', ')}，两种去法的四角偏移 ${JSON.stringify(decided.offsets)}`)
    }
    if (!full) log(`检测到边条，内容范围 (${box.join(', ')})，按 ${mode} 处理`)
  }

  // ---- 第二遍：去边、缩放、编码 ----
  // 画布按原片画幅取：crop 模式下去边后的画面会被拉回原画幅，与 pack_atlas 一致
  const canvas: [number, number] = [roundHalfEven((targetHeight * width) / height / 2) * 2, targetHeight]
  const small: [number, number] = [SMALL_WIDTH, roundHalfEven((SMALL_WIDTH * canvas[1]) / canvas[0])]
  const target = new OffscreenCanvas(...canvas)
  const targetContext = context(target)
  const [x0, y0, x1, y1] = box
  const barsPresent = clean && !(x0 === 0 && y0 === 0 && x1 === width && y1 === height)
  let sheet: OffscreenCanvas | null = null
  const jpegs: Promise<Blob>[] = []
  const grays: Plane<Uint8Array>[] = []
  const times: number[] = []
  const firstCts = Math.min(...track.samples.map(sample => sample.cts))
  const order = presentationOrder(track)

  await decode(track, bytes, (frame, index) => {
    times.push(Math.round(((track.samples[order[index]].cts - firstCts) / track.timescale) * 1e4) / 1e4)
    if (barsPresent && mode === 'crop') {
      targetContext.drawImage(frame, x0, y0, x1 - x0, y1 - y0, 0, 0, ...canvas)
    } else if (barsPresent) {
      // fill：紧邻的一列 / 一行像素拉伸盖住边条，相当于 copyMakeBorder 的 BORDER_REPLICATE
      sheet ??= new OffscreenCanvas(width, height)
      const ctx = context(sheet)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(frame, 0, 0)
      if (x0 > 0) ctx.drawImage(sheet, x0, 0, 1, height, 0, 0, x0, height)
      if (x1 < width) ctx.drawImage(sheet, x1 - 1, 0, 1, height, x1, 0, width - x1, height)
      if (y0 > 0) ctx.drawImage(sheet, 0, y0, width, 1, 0, 0, width, y0)
      if (y1 < height) ctx.drawImage(sheet, 0, y1 - 1, width, 1, 0, y1, width, height - y1)
      targetContext.drawImage(sheet, 0, 0, ...canvas)
    } else {
      targetContext.drawImage(frame, 0, 0, ...canvas)
    }
    // convertToBlob 调用时就拍下画布内容，画布可以马上画下一帧
    jpegs.push(target.convertToBlob({ type: 'image/jpeg', quality: 0.88 }))
    if (analyze) {
      const rgba = targetContext.getImageData(0, 0, ...canvas).data
      grays.push(grayFromRGBA(resize(rgba, canvas[0], canvas[1], 4, small[0], small[1], 'area'), small[0], small[1]))
    }
  })
  if (times.length < 4) throw new Error('视频至少需要四帧')
  const frames = await Promise.all(jpegs)
  log(`抽出 ${times.length} 帧，画布 ${canvas[0]}×${canvas[1]}`)

  const meta: FramesMeta = {
    count: times.length, times, fps: Math.round((track.fps > 0 ? track.fps : 25) * 1000) / 1000, canvas,
    source_size: [width, height], bars: { box: [...box], mode },
  }
  if (analyze) {
    log('计算动作量曲线')
    const motion = motionCurve(grays).map(value => Math.round(value * 1e4) / 1e4)
    meta.motion = motion
    meta.suggestion = suggest(grays, times, motion)
  }
  return { meta, frames }
}

self.onmessage = async (event: MessageEvent<ExtractRequest>) => {
  try {
    const { meta, frames } = await extract(event.data)
    post({ type: 'done', meta, frames })
  } catch (error) {
    if (error instanceof UnsupportedVideo) post({ type: 'unsupported', reason: error.message })
    else post({ type: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}
