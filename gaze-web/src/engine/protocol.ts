// 主线程与 Pyodide Worker 之间的消息。Worker 无状态：每个任务带齐输入文件，跑完把输出目录整体交回。

/** 相对任务目录的路径 → 文件内容。Blob 在线程间按引用传递，不复制。 */
export type FileMap = Record<string, Blob>

export interface RunRequest {
  type: 'run'
  id: number
  /** src/engine/py 下的脚本名，如 pack_atlas.py */
  script: string
  argv: (string | number)[]
  files: FileMap
  /** 要交回的输出目录（相对任务目录） */
  collect: string[]
}

export type WorkerRequest = { type: 'init'; base: string } | RunRequest

export type WorkerMessage =
  | { type: 'progress'; stage: string }
  | { type: 'ready'; ms: number }
  | { type: 'init-error'; error: string }
  | { type: 'log'; id: number; line: string }
  | { type: 'done'; id: number; files: FileMap; ms: number }
  | { type: 'error'; id: number; error: string }
