import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { engineState, subscribeEngine } from '../engine/client'
import * as db from '../store/db'
import { readBuild } from '../store/pipeline'
import { useProject } from '../store/project'

export function useEngine() {
  return useSyncExternalStore(subscribeEngine, engineState)
}

/** 项目里存的单个文件，文件更新后自动重读。 */
export function useStoredFile(name: string): Blob | null {
  const project = useProject(state => state.project)
  const stamp = project?.files[name]?.at
  const [blob, setBlob] = useState<Blob | null>(null)
  useEffect(() => {
    if (!project || !stamp) { setBlob(null); return }
    let alive = true
    db.getValue<Blob>(db.fileKey(project.id, name)).then(value => alive && setBlob(value ?? null))
    return () => { alive = false }
  }, [project?.id, name, stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  return blob
}

export function useBuild(build: string | undefined) {
  const [value, setValue] = useState<db.StoredBuild | null>(null)
  useEffect(() => {
    if (!build) { setValue(null); return }
    let alive = true
    readBuild(build).then(result => alive && setValue(result), () => alive && setValue(null))
    return () => { alive = false }
  }, [build])
  return value
}

/** 监听 iframe 里工作台发来的消息（gaze:ready、gaze:feedback、gaze:idle）。 */
export function useAtlasMessages(handlers: Record<string, (data: any) => void>) {
  const latest = useRef(handlers)
  latest.current = handlers
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.origin !== location.origin || typeof event.data?.type !== 'string') return
      latest.current[event.data.type]?.(event.data)
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [])
}
