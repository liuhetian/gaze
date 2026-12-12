/// <reference lib="webworker" />
// Pyodide 执行器：在内存文件系统里运行 src/engine/py 下的 Python 脚本。
import type { PyodideAPI } from 'pyodide'
import type { FileMap, RunRequest, WorkerMessage, WorkerRequest } from './protocol'
import workbench from './workbench.html?raw'

// 脚本和图集模板都随站点打包。pack_atlas.py 按 scripts/../assets 找模板，内存文件系统里保持这个结构。
const SCRIPTS = import.meta.glob<string>('./py/*.py', { query: '?raw', import: 'default', eager: true })
const APP = '/gaze'

declare const self: DedicatedWorkerGlobalScope
let py: PyodideAPI | null = null
let currentJob: number | null = null

const post = (message: WorkerMessage) => self.postMessage(message)

async function init(base: string) {
  const started = performance.now()
  post({ type: 'progress', stage: '下载 Python 运行时' })
  const { loadPyodide } = await import(/* @vite-ignore */ `${base}pyodide/pyodide.mjs`)
  py = (await loadPyodide({ indexURL: `${base}pyodide/` })) as PyodideAPI
  post({ type: 'progress', stage: '加载 numpy、OpenCV、Pillow' })
  const packages: string[] = await (await fetch(`${base}pyodide/packages.json`)).json()
  await py.loadPackage(packages, { messageCallback: () => {} })
  py.FS.mkdirTree(`${APP}/scripts`)
  py.FS.mkdirTree(`${APP}/assets`)
  py.FS.mkdirTree('/jobs')
  for (const [path, text] of Object.entries(SCRIPTS)) py.FS.writeFile(`${APP}/scripts/${path.split('/').pop()}`, text)
  py.FS.writeFile(`${APP}/assets/workbench.html`, workbench)
  const log = (line: string) => currentJob !== null && post({ type: 'log', id: currentJob, line })
  py.setStdout({ batched: log })
  py.setStderr({ batched: log })
  py.runPython(`
import sys, os, runpy, traceback
sys.path.insert(0, '${APP}/scripts')

def _gaze_run(directory, script, argv):
    os.chdir(directory)
    sys.argv = [script, *argv]
    try:
        runpy.run_path('${APP}/scripts/' + script, run_name='__main__')
    except SystemExit as exit:
        if exit.code not in (0, None):
            raise RuntimeError(str(exit.code)) from None
`)
  post({ type: 'ready', ms: Math.round(performance.now() - started) })
}

function walk(root: string, prefix = ''): string[] {
  const fs = py!.FS
  return fs.readdir(root).filter((name: string) => name !== '.' && name !== '..').flatMap((name: string) => {
    const path = `${root}/${name}`
    return fs.isDir(fs.stat(path).mode) ? walk(path, `${prefix}${name}/`) : [`${prefix}${name}`]
  })
}

function remove(path: string) {
  const fs = py!.FS
  if (!fs.analyzePath(path).exists) return
  if (fs.isDir(fs.stat(path).mode)) {
    for (const name of fs.readdir(path)) if (name !== '.' && name !== '..') remove(`${path}/${name}`)
    fs.rmdir(path)
  } else fs.unlink(path)
}

async function run(job: RunRequest) {
  const fs = py!.FS
  const directory = `/jobs/${job.id}`
  const started = performance.now()
  currentJob = job.id
  try {
    fs.mkdirTree(directory)
    for (const [path, blob] of Object.entries(job.files)) {
      const target = `${directory}/${path}`
      fs.mkdirTree(target.slice(0, target.lastIndexOf('/')))
      fs.writeFile(target, new Uint8Array(await blob.arrayBuffer()))
    }
    const runner = py!.globals.get('_gaze_run')
    try {
      runner(directory, job.script, job.argv.map(String))
    } finally {
      runner.destroy()
    }
    const files: FileMap = {}
    for (const output of job.collect) {
      const root = `${directory}/${output}`
      if (!fs.analyzePath(root).exists) continue
      for (const relative of walk(root)) {
        const data = fs.readFile(`${root}/${relative}`) as Uint8Array
        files[`${output}/${relative}`] = new Blob([data as BlobPart])
      }
    }
    post({ type: 'done', id: job.id, files, ms: Math.round(performance.now() - started) })
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    // Pyodide 的 PythonError 把整段回溯放在 message 里，取最后几行给人看
    const lines = text.trim().split('\n')
    post({ type: 'error', id: job.id, error: lines.slice(-4).join('\n') })
  } finally {
    currentJob = null
    try { fs.chdir('/'); remove(directory) } catch { /* 清理失败不影响结果 */ }
  }
}

let queue = Promise.resolve()
self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data
  if (message.type === 'init') {
    queue = queue.then(() => init(message.base)).catch(error => post({ type: 'init-error', error: String(error) }))
  } else {
    queue = queue.then(() => run(message))
  }
}
