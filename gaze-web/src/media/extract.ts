// 主线程这边的抽帧入口：每次抽帧开一个 Worker，做完或取消就关掉。
import { CancelledError } from '../engine/client'
import type { FramesMeta } from '../store/types'
import type { ExtractMessage, ExtractRequest } from './extract.worker'
import { UnsupportedVideo } from './mp4'

export { UnsupportedVideo }

export interface ExtractJob {
  run: (log: (line: string) => void) => Promise<{ meta: FramesMeta; frames: Blob[] }>
  cancel: () => void
}

/** 准备一次抽帧。run() 开始执行；浏览器解不了这个视频时以 UnsupportedVideo 失败，调用方改用 Python。 */
export function extractJob(request: ExtractRequest): ExtractJob {
  let worker: Worker | null = null
  let reject: ((error: Error) => void) | null = null
  return {
    run: log => new Promise((resolve, fail) => {
      reject = fail
      worker = new Worker(new URL('./extract.worker.ts', import.meta.url), { type: 'module' })
      const finish = () => { worker?.terminate(); worker = null }
      worker.onmessage = (event: MessageEvent<ExtractMessage>) => {
        const message = event.data
        if (message.type === 'log') log(message.line)
        else if (message.type === 'done') { finish(); resolve({ meta: message.meta, frames: message.frames }) }
        else if (message.type === 'unsupported') { finish(); fail(new UnsupportedVideo(message.reason)) }
        else { finish(); fail(new Error(message.error)) }
      }
      worker.onerror = event => { finish(); fail(new UnsupportedVideo(event.message || '抽帧 Worker 出错')) }
      worker.postMessage(request)
    }),
    cancel: () => {
      worker?.terminate()
      worker = null
      reject?.(new CancelledError())
    },
  }
}
