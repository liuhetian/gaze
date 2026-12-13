import { useCallback, useEffect, useRef, useState } from 'react'
import { cancelAll } from '../engine/client'
import { useEngine } from './hooks'
import { Terminal, X } from './icons'
import { Button, confirmDialog, IconButton, useDismiss } from './ui'

/** 顶栏右侧：运行时加载状态、正在跑的任务、取消、日志。点状态胶囊看日志。 */
export function EngineBar() {
  const engine = useEngine()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const wrapper = useDismiss(open, close)
  const box = useRef<HTMLPreElement>(null)
  useEffect(() => { if (open && box.current) box.current.scrollTop = box.current.scrollHeight }, [open, engine.log])

  let dot, status
  // Python 任务排着队等运行时下载时，显示下载进度更有用
  if (engine.busy && !(engine.pythonBusy && engine.status === 'loading')) {
    dot = <Spinner />
    status = <span className="text-accent">{engine.busy}…</span>
  } else if (engine.status === 'loading') {
    dot = <span className="size-2 animate-pulse rounded-full bg-amber-500" />
    status = <span className="text-warn">正在准备计算环境：{engine.stage}…（首次约 27 MB）</span>
  } else if (engine.status === 'failed') {
    dot = <span className="size-2 rounded-full bg-danger" />
    status = <span className="text-danger">计算环境加载失败：{engine.error}</span>
  } else if (engine.status === 'ready') {
    dot = <span className="size-2 rounded-full bg-emerald-500 shadow-[0_0_0_3px] shadow-emerald-500/15" />
    status = <span className="text-ink-2">计算环境就绪{engine.loadMs ? `（加载 ${(engine.loadMs / 1000).toFixed(1)} 秒）` : ''}</span>
  } else {
    dot = <span className="size-2 rounded-full bg-faint" />
    status = <span className="text-faint">计算环境未启动</span>
  }
  const title = engine.status === 'idle' ? '打包、回正、抠图用的 Python 环境，进入选帧时自动下载（约 27 MB）。点击查看运行日志' : '查看运行日志'

  return (
    <div ref={wrapper} className="relative flex items-center gap-1 text-xs">
      <button type="button" onClick={() => setOpen(!open)} title={title} aria-expanded={open}
        className={`flex h-8 max-w-[420px] items-center gap-2 rounded-full border px-3 transition-colors ${open ? 'border-accent-line bg-accent-soft' : 'border-line bg-surface hover:bg-soft'}`}>
        {dot}
        <span className="truncate">{status}</span>
        <Terminal size={13} className="text-faint" />
      </button>
      {engine.busy && (
        <Button variant="ghost" size="sm" onClick={async () => {
          const body = engine.pythonBusy ? '计算环境会重新加载。' : '已经做完的部分不会保存。'
          if (await confirmDialog({ title: '取消正在运行的任务？', body, confirm: '取消任务', cancel: '继续运行', danger: true })) cancelAll()
        }}>取消</Button>
      )}
      {open && (
        <div className="ui-fade absolute right-0 top-10 z-50 w-[560px] overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 shadow-pop">
          <div className="flex items-center justify-between border-b border-white/10 py-1 pl-3 pr-1 text-zinc-400">
            <span className="flex items-center gap-1.5 font-medium"><Terminal size={13} />运行日志</span>
            <IconButton title="关闭" className="size-7 text-zinc-400 hover:bg-white/10 hover:text-white" onClick={close}><X size={14} /></IconButton>
          </div>
          <pre ref={box} className="h-80 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-relaxed text-zinc-100">
            {engine.log.length ? engine.log.join('\n') : '还没有输出'}
          </pre>
        </div>
      )}
    </div>
  )
}

export function Spinner() {
  return <span className="inline-block size-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent text-accent" />
}
