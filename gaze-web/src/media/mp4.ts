// 最小 MP4 / MOV 解析：找到第一条视频轨，列出每个样本的位置、大小、显示时间，供 WebCodecs 解码。
// 只支持 H.264（avc1 / avc3）和非分片文件；其他情况抛 UnsupportedVideo，由调用方改用 Python 抽帧。

export class UnsupportedVideo extends Error { name = 'UnsupportedVideo' }

export interface Sample {
  offset: number
  size: number
  /** 显示时间，单位为轨道 timescale */
  cts: number
  duration: number
  key: boolean
}

export interface VideoTrack {
  codec: string
  /** avcC 的内容，作为 VideoDecoder 的 description */
  description: Uint8Array
  width: number
  height: number
  timescale: number
  /** 解码顺序 */
  samples: Sample[]
  /** cv2 CAP_PROP_FPS 的等价值：样本数 / 时长 */
  fps: number
}

interface Box { type: string; start: number; end: number; body: number }

function* boxes(view: DataView, start: number, end: number): Generator<Box> {
  let offset = start
  while (offset + 8 <= end) {
    let size = view.getUint32(offset)
    const type = String.fromCharCode(view.getUint8(offset + 4), view.getUint8(offset + 5), view.getUint8(offset + 6), view.getUint8(offset + 7))
    let body = offset + 8
    if (size === 1) {
      size = Number(view.getBigUint64(offset + 8))
      body += 8
    } else if (size === 0) {
      size = end - offset
    }
    if (size < 8 || offset + size > end) throw new UnsupportedVideo(`MP4 结构损坏（${type}）`)
    yield { type, start: offset, end: offset + size, body }
    offset += size
  }
}

function child(view: DataView, parent: Box, type: string): Box | undefined {
  for (const box of boxes(view, parent.body, parent.end)) if (box.type === type) return box
}

function path(view: DataView, parent: Box, ...types: string[]): Box | undefined {
  let current: Box | undefined = parent
  for (const type of types) {
    current = current && child(view, current, type)
  }
  return current
}

export function parseMp4(buffer: ArrayBuffer): VideoTrack {
  const view = new DataView(buffer)
  let moov: Box | undefined
  let fragmented = false
  for (const box of boxes(view, 0, buffer.byteLength)) {
    if (box.type === 'moov') moov = box
    if (box.type === 'moof') fragmented = true
  }
  if (!moov) throw new UnsupportedVideo('不是 MP4 / MOV 文件')
  if (fragmented) throw new UnsupportedVideo('分片 MP4')
  const mvhd = child(view, moov, 'mvhd')
  const movieTimescale = mvhd ? view.getUint32(mvhd.body + (view.getUint8(mvhd.body) === 1 ? 20 : 12)) : 0

  for (const trak of boxes(view, moov.body, moov.end)) {
    if (trak.type !== 'trak') continue
    const hdlr = path(view, trak, 'mdia', 'hdlr')
    if (!hdlr || readType(view, hdlr.body + 8) !== 'vide') continue
    return readTrack(view, trak, movieTimescale)
  }
  throw new UnsupportedVideo('文件里没有视频轨')
}

function readType(view: DataView, offset: number) {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3))
}

function readTrack(view: DataView, trak: Box, movieTimescale: number): VideoTrack {
  const mdhd = path(view, trak, 'mdia', 'mdhd')!
  const version = view.getUint8(mdhd.body)
  const timescale = view.getUint32(mdhd.body + (version === 1 ? 20 : 12))
  const stbl = path(view, trak, 'mdia', 'minf', 'stbl')
  if (!stbl || !timescale) throw new UnsupportedVideo('视频轨缺少样本表')

  // ---- 编码 ----
  const stsd = child(view, stbl, 'stsd')!
  const entry = boxes(view, stsd.body + 8, stsd.end).next().value as Box | undefined
  if (!entry || (entry.type !== 'avc1' && entry.type !== 'avc3')) throw new UnsupportedVideo(`编码 ${entry?.type ?? '未知'} 不是 H.264`)
  const width = view.getUint16(entry.body + 24)
  const height = view.getUint16(entry.body + 26)
  let avcC: Box | undefined
  for (const box of boxes(view, entry.body + 78, entry.end)) if (box.type === 'avcC') avcC = box
  if (!avcC) throw new UnsupportedVideo('缺少 avcC')
  const description = new Uint8Array(view.buffer, avcC.body, avcC.end - avcC.body).slice()
  const hex = (value: number) => value.toString(16).padStart(2, '0')
  const codec = `avc1.${hex(description[1])}${hex(description[2])}${hex(description[3])}`

  // ---- 样本表 ----
  const table = (type: string) => child(view, stbl, type)
  const stsz = table('stsz')
  if (!stsz) throw new UnsupportedVideo('缺少 stsz')
  const fixed = view.getUint32(stsz.body + 4)
  const count = view.getUint32(stsz.body + 8)
  const sizes = new Array<number>(count)
  for (let i = 0; i < count; i++) sizes[i] = fixed || view.getUint32(stsz.body + 12 + i * 4)

  const chunks: number[] = []
  const stco = table('stco'), co64 = table('co64')
  if (stco) for (let i = 0, n = view.getUint32(stco.body + 4); i < n; i++) chunks.push(view.getUint32(stco.body + 8 + i * 4))
  else if (co64) for (let i = 0, n = view.getUint32(co64.body + 4); i < n; i++) chunks.push(Number(view.getBigUint64(co64.body + 8 + i * 8)))
  else throw new UnsupportedVideo('缺少 stco')

  const stsc = table('stsc')!
  const runs: { first: number; perChunk: number }[] = []
  for (let i = 0, n = view.getUint32(stsc.body + 4); i < n; i++) {
    runs.push({ first: view.getUint32(stsc.body + 8 + i * 12) - 1, perChunk: view.getUint32(stsc.body + 12 + i * 12) })
  }
  const offsets = new Array<number>(count)
  let sample = 0
  for (let r = 0; r < runs.length && sample < count; r++) {
    const last = r + 1 < runs.length ? runs[r + 1].first : chunks.length
    for (let c = runs[r].first; c < last && sample < count; c++) {
      let offset = chunks[c]
      for (let k = 0; k < runs[r].perChunk && sample < count; k++) {
        offsets[sample] = offset
        offset += sizes[sample++]
      }
    }
  }
  if (sample < count) throw new UnsupportedVideo('样本表不完整')

  const durations = new Array<number>(count)
  const stts = table('stts')!
  sample = 0
  for (let i = 0, n = view.getUint32(stts.body + 4); i < n; i++) {
    const runCount = view.getUint32(stts.body + 8 + i * 8), delta = view.getUint32(stts.body + 12 + i * 8)
    for (let k = 0; k < runCount && sample < count; k++) durations[sample++] = delta
  }
  if (sample < count) throw new UnsupportedVideo('时间表不完整')

  const composition = new Array<number>(count).fill(0)
  const ctts = table('ctts')
  if (ctts) {
    const signed = view.getUint8(ctts.body) === 1
    sample = 0
    for (let i = 0, n = view.getUint32(ctts.body + 4); i < n; i++) {
      const runCount = view.getUint32(ctts.body + 8 + i * 8)
      const offset = signed ? view.getInt32(ctts.body + 12 + i * 8) : view.getUint32(ctts.body + 12 + i * 8)
      for (let k = 0; k < runCount && sample < count; k++) composition[sample++] = offset
    }
  }

  const stss = table('stss')
  const keys = stss ? new Set<number>() : null
  if (stss && keys) for (let i = 0, n = view.getUint32(stss.body + 4); i < n; i++) keys.add(view.getUint32(stss.body + 8 + i * 4) - 1)

  const samples: Sample[] = []
  let dts = 0
  for (let i = 0; i < count; i++) {
    samples.push({ offset: offsets[i], size: sizes[i], cts: dts + composition[i], duration: durations[i], key: keys ? keys.has(i) : true })
    dts += durations[i]
  }
  if (!samples.length || !samples[0].key) throw new UnsupportedVideo('视频不以关键帧开头')

  checkEditList(view, trak, samples, timescale, movieTimescale)
  const total = dts
  return { codec, description, width, height, timescale, samples, fps: total > 0 ? (count * timescale) / total : 0 }
}

/** 编辑表会让 FFmpeg（也就是 Python 里的 cv2）丢掉开头或结尾的帧，帧号就对不上了。遇到这种文件交给 Python。 */
function checkEditList(view: DataView, trak: Box, samples: Sample[], timescale: number, movieTimescale: number) {
  const elst = path(view, trak, 'edts', 'elst')
  if (!elst) return
  const version = view.getUint8(elst.body)
  const n = view.getUint32(elst.body + 4)
  const edits: { duration: number; time: number }[] = []
  for (let i = 0; i < n; i++) {
    const at = elst.body + 8 + i * (version === 1 ? 20 : 12)
    const duration = version === 1 ? Number(view.getBigUint64(at)) : view.getUint32(at)
    const time = version === 1 ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4)
    if (time !== -1) edits.push({ duration, time })   // -1 是开头的空白段，不影响帧
  }
  if (!edits.length) return
  if (edits.length > 1) throw new UnsupportedVideo('视频带多段编辑表')
  const [{ duration, time }] = edits
  const first = Math.min(...samples.map(item => item.cts))
  const last = Math.max(...samples.map(item => item.cts))
  if (time > first) throw new UnsupportedVideo('编辑表裁掉了开头的帧')
  if (duration && movieTimescale) {
    const end = time + (duration * timescale) / movieTimescale
    if (last >= end + 0.5) throw new UnsupportedVideo('编辑表裁掉了结尾的帧')
  }
}

/** 按显示顺序排列的样本序号（帧号 = 在这个数组里的位置）。 */
export function presentationOrder(track: VideoTrack): number[] {
  return track.samples.map((_, i) => i).sort((a, b) => track.samples[a].cts - track.samples[b].cts)
}
