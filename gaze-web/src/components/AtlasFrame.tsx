import { useEffect, useState } from 'react'
import { type AtlasPage, makeAtlasPage } from '../core/atlasPage'
import type { FileMap } from '../engine/protocol'
import { useAtlasMessages } from './hooks'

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
  if (!files) return <div className="grid h-full place-items-center text-sm text-zinc-400">还没有图集</div>
  return (
    <div className="relative h-full w-full">
      {page && <iframe key={page.url} src={page.url} title="图集预览" className="h-full w-full border-0 bg-white" />}
      {renderer && renderer !== 'WebGL 2' && (
        <p className="absolute bottom-2 left-2 rounded bg-amber-100 px-2 py-1 text-xs text-amber-900">
          当前浏览器用 {renderer} 渲染，没有光流和待机，效果会比实际差
        </p>
      )}
    </div>
  )
}
