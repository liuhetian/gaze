// 选帧用的帧缓存：全片解成小位图常驻内存，拖动时直接换图；停下后再换成原尺寸。
import { useEffect, useState } from 'react'
import { readFrames } from '../store/pipeline'
import { useProject } from '../store/project'

export const PREVIEW_WIDTH = 400

export interface FrameSet {
  blobs: Blob[]
  previews: ImageBitmap[]
  full: (index: number) => Promise<ImageBitmap>
}

const cache = new Map<string, Promise<FrameSet>>()

async function load(kind: 'orbit' | 'return', onProgress: (done: number, total: number) => void): Promise<FrameSet> {
  const blobs = await readFrames(kind)
  const previews: ImageBitmap[] = new Array(blobs.length)
  let done = 0
  // 分批解码，不一次占满
  const batch = 16
  for (let start = 0; start < blobs.length; start += batch) {
    await Promise.all(blobs.slice(start, start + batch).map(async (blob, offset) => {
      const probe = await createImageBitmap(blob, { resizeWidth: PREVIEW_WIDTH, resizeQuality: 'medium' })
      previews[start + offset] = probe
      done++
    }))
    onProgress(done, blobs.length)
  }
  const recent = new Map<number, Promise<ImageBitmap>>()
  const full = (index: number) => {
    let entry = recent.get(index)
    if (!entry) {
      entry = createImageBitmap(blobs[index])
      recent.set(index, entry)
      if (recent.size > 8) {
        const [oldest, bitmap] = recent.entries().next().value!
        recent.delete(oldest)
        bitmap.then(value => value.close())
      }
    }
    return entry
  }
  return { blobs, previews, full }
}

/** 当前项目某段视频的帧。视频换了（抽帧时间变了）会重新加载。 */
export function useFrames(kind: 'orbit' | 'return') {
  const project = useProject(state => state.project)
  const meta = kind === 'orbit' ? project?.orbitMeta : project?.returnMeta
  const stamp = project && meta ? `${project.id}/${kind}/${project.files[`${kind}.mp4`]?.at}/${meta.count}` : null
  const [frames, setFrames] = useState<FrameSet | null>(null)
  const [progress, setProgress] = useState<[number, number]>([0, 0])
  useEffect(() => {
    if (!stamp) { setFrames(null); return }
    let alive = true
    if (!cache.has(stamp)) {
      // 只留当前这一套，释放别的项目或旧视频的位图
      for (const [key, value] of cache) if (key.split('/')[1] === kind) {
        cache.delete(key)
        value.then(set => set.previews.forEach(bitmap => bitmap.close()))
      }
      cache.set(stamp, load(kind, (done, total) => alive && setProgress([done, total])))
    }
    cache.get(stamp)!.then(set => alive && setFrames(set))
    return () => { alive = false }
  }, [stamp, kind])
  return { frames, progress }
}
