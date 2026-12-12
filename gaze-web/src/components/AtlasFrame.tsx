import { useEffect, useState } from 'react'
import { type AtlasPage, makeAtlasPage } from '../core/atlasPage'
import type { FileMap } from '../engine/protocol'
import { useAtlasMessages } from './hooks'
import { AlertTriangle, Package } from './icons'

/** 内存里的图集放进 iframe 预览。 */
export function AtlasFrame({ files, view = false }: { files: FileMap | null; view?: boolean }) {
  const [page, setPage] = useState<AtlasPage | null>(null)
  const [renderer, setRenderer] = useState<string>()
  useAtlasMessages({ 'gaze:ready': data => setRenderer(data.renderer) })
  useEffect(() => {
    if (!files) return
    let made: AtlasPage | null = null
    let alive = true
    makeAtlasPage(files, { view }).then(result => {
      if (alive) { made = result; setPage(result); setRenderer(undefined) } else result.revoke()
    })
    return () => { alive = false; made?.revoke() }
  }, [files, view])
  if (!files) return (
    <div className="grid h-full place-items-center">
      <div className="space-y-3 text-center">
        <div className="mx-auto grid size-14 place-items-center rounded-full bg-accent-soft text-accent"><Package size={26} /></div>
        <p className="text-sm text-muted">还没有图集</p>
      </div>
    </div>
  )
  return (
    <div className="relative h-full w-full">
      {page && <iframe key={page.url} src={page.url} title="图集预览" className="h-full w-full border-0 bg-white" />}
      {renderer && renderer !== 'WebGL 2' && (
        <p className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-lg border border-warn-line bg-warn-soft px-2.5 py-1.5 text-xs text-warn shadow-card">
          <AlertTriangle size={13} />
          当前浏览器用 {renderer} 渲染，没有光流和待机，效果会比实际差
        </p>
      )}
    </div>
  )
}
