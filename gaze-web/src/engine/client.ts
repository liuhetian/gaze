// 主线程这边的 Pyodide 执行器：一个 Worker，任务排队顺序执行，可取消（直接重启 Worker）。
// 运行时按需加载：第一次 warmUp() 或 runScript() 时才下载。在浏览器里直接用 TS 跑的任务（runLocal）
// 也登记在这里，和 Python 任务共用同一个状态胶囊和日志。
import type { FileMap, WorkerMessage } from './protocol'

export interface EngineState {
  status: 'idle' | 'loading' | 'ready' | 'failed'
  stage: string
  loadMs?: number
  error?: string
  /** 正在跑的任务说明，空表示空闲 */
  busy: string | null
  /** 正在跑的是 Python 任务（取消时要重启运行时） */
  pythonBusy: boolean
  /** 最近的脚本输出，跨任务滚动保留 */
  log: string[]
}

export interface RunOptions {
  script: string
  argv: (string | number)[]
  files: FileMap
  collect: string[]
  label: string
  onLog?: (line: string) => void
}

export interface RunResult { files: FileMap; log: string[]; ms: number }

export class CancelledError extends Error {
  constructor() { super('任务已取消') }
}

type Pending = { resolve: (result: RunResult) => void; reject: (error: Error) => void; options: RunOptions; log: string[] }

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()
const order: number[] = []
let state: EngineState = { status: 'idle', stage: '', busy: null, pythonBusy: false, log: [] }
/** 在浏览器里直接跑的 TS 任务：说明和取消办法 */
const local: { label: string; cancel?: () => void }[] = []
const listeners = new Set<(state: EngineState) => void>()

function setState(patch: Partial<EngineState>) {
  state = { ...state, ...patch }
  listeners.forEach(listener => listener(state))
}

export function engineState() { return state }
export function subscribeEngine(listener: (state: EngineState) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function appendLog(line: string) {
  setState({ log: [...state.log.slice(-299), line] })
}

function refreshBusy() {
  const head = order[0]
  const python = head === undefined ? null : pending.get(head)!.options.label
  setState({ busy: python ?? local[0]?.label ?? null, pythonBusy: python !== null })
}

function start() {
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  setState({ status: 'loading', stage: '启动', error: undefined })
  worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
    const message = event.data
    switch (message.type) {
      case 'progress': setState({ stage: message.stage }); break
      case 'ready': setState({ status: 'ready', stage: '', loadMs: message.ms }); break
      case 'init-error': setState({ status: 'failed', error: message.error }); break
      case 'log': {
        const job = pending.get(message.id)
        job?.log.push(message.line)
        job?.options.onLog?.(message.line)
        appendLog(message.line)
        break
      }
      case 'done':
      case 'error': {
        const job = pending.get(message.id)
        pending.delete(message.id)
        order.splice(order.indexOf(message.id), 1)
        refreshBusy()
        if (!job) break
        appendLog(message.type === 'done' ? `✓ ${job.options.label}（${(message.ms / 1000).toFixed(1)} 秒）` : `✗ ${job.options.label}`)
        if (message.type === 'done') job.resolve({ files: message.files, log: job.log, ms: message.ms })
        else {
          // 脚本用 parser.exit 报错时只有退出码，真正的原因在最后几行输出里
          const detail = /^\d+$/.test(message.error.trim()) ? job.log.slice(-3).join('\n') : message.error
          job.reject(new Error(detail || `${job.options.script} 失败`))
        }
        break
      }
    }
  }
  worker.onerror = event => setState({ status: 'failed', error: event.message || 'Worker 出错' })
  worker.postMessage({ type: 'init', base: new URL('./', document.baseURI).href })
}

/** 预热：开始在后台下载运行时。进入选帧等要用 Python 的步骤时调用，用户操作时它在后台加载。 */
export function warmUp() {
  if (!worker) start()
}

export function runScript(options: RunOptions): Promise<RunResult> {
  warmUp()
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, options, log: [] })
    appendLog(`▶ ${options.label}`)
    order.push(id)
    refreshBusy()
    worker!.postMessage({ type: 'run', id, script: options.script, argv: options.argv, files: options.files, collect: options.collect })
  })
}

/** 在浏览器里直接跑一个 TS 任务，状态和日志与 Python 任务一样显示。cancel 用于「取消」按钮。 */
export async function runLocal<T>(label: string, task: (log: (line: string) => void) => Promise<T>, cancel?: () => void): Promise<T> {
  const entry = { label, cancel }
  local.push(entry)
  appendLog(`▶ ${label}`)
  refreshBusy()
  const started = performance.now()
  try {
    const result = await task(appendLog)
    appendLog(`✓ ${label}（${((performance.now() - started) / 1000).toFixed(1)} 秒）`)
    return result
  } catch (error) {
    appendLog(`✗ ${label}`)
    throw error
  } finally {
    local.splice(local.indexOf(entry), 1)
    refreshBusy()
  }
}

/** 取消全部任务。TS 任务各自中止；Python 里的计算无法中断，只能重启 Worker（运行时会重新加载，有浏览器缓存时很快）。 */
export function cancelAll() {
  for (const entry of [...local]) entry.cancel?.()
  if (!worker) return
  worker.terminate()
  worker = null
  for (const job of pending.values()) job.reject(new CancelledError())
  pending.clear()
  order.length = 0
  refreshBusy()
  start()
}
