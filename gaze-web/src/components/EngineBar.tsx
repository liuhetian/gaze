import { useEffect, useRef, useState } from 'react'
import { cancelAll } from '../engine/client'
import { useEngine } from './hooks'
import { Button } from './ui'

/** 顶栏右侧：运行时加载状态、正在跑的任务、取消、日志。 */
export function EngineBar() {
  const engine = useEngine()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLPreElement>(null)
  useEffect(() => { if (open && box.current) box.current.scrollTop = box.current.scrollHeight }, [open, engine.log])

  let status
  if (engine.status === 'loading') status = <span className="text-amber-700">正在准备计算环境：{engine.stage}…（首次约 28 MB）</span>
  else if (engine.status === 'failed') status = <span className="text-red-700">计算环境加载失败：{engine.error}</span>
  else if (engine.busy) status = <span className="text-indigo-700"><Spinner />{engine.busy}…</span>
  else if (engine.status === 'ready') status = <span className="text-zinc-500">计算环境就绪{engine.loadMs ? `（加载 ${(engine.loadMs / 1000).toFixed(1)} 秒）` : ''}</span>
  else status = <span className="text-zinc-400">计算环境未启动</span>

  return (
    <div className="relative flex items-center gap-2 text-xs">
      {status}
      {engine.busy && <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => confirm('取消正在运行的任务？计算环境会重新加载。') && cancelAll()}>取消</Button>}
      <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setOpen(!open)}>日志</Button>
      {open && (
        <pre ref={box} className="absolute right-0 top-8 z-50 h-80 w-[560px] overflow-auto whitespace-pre-wrap rounded-lg bg-zinc-900 p-3 text-[11px] leading-relaxed text-zinc-100 shadow-xl">
          {engine.log.length ? engine.log.join('\n') : '还没有输出'}
        </pre>
      )}
    </div>
  )
}

export function Spinner() {
  return <span className="mr-1.5 inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent align-[-2px]" />
}
