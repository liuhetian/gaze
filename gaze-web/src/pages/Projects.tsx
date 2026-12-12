import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { EngineBar } from '../components/EngineBar'
import { ACCEPT, Button, ErrorNote, FileButton, inputClass, useAction } from '../components/ui'
import { importProject } from '../store/archive'
import * as db from '../store/db'
import { createProject } from '../store/project'
import type { Project } from '../store/types'

export default function Projects() {
  const [projects, setProjects] = useState<Project[]>([])
  const [covers, setCovers] = useState<Record<string, string>>({})
  const [name, setName] = useState('')
  const navigate = useNavigate()
  const action = useAction()

  const refresh = async () => {
    const list = await db.listProjects()
    setProjects(list)
    const urls: Record<string, string> = {}
    for (const project of list) {
      const cover = project.files['front.png'] ? 'front.png' : project.files['source.png'] ? 'source.png' : null
      const blob = cover && await db.getValue<Blob>(db.fileKey(project.id, cover))
      if (blob) urls[project.id] = URL.createObjectURL(blob)
    }
    setCovers(previous => { Object.values(previous).forEach(url => URL.revokeObjectURL(url)); return urls })
  }
  useEffect(() => { refresh() }, [])

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Gaze Web · 视线跟随工作台</h1>
          <p className="text-sm text-zinc-500">纯前端：素材和计算都在这个浏览器里，不上传到任何服务器。</p>
        </div>
        <EngineBar />
      </header>

      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-zinc-200 bg-white p-4">
        <input className={`${inputClass} max-w-xs`} placeholder="新项目名称，例如角色名" value={name}
          onChange={event => setName(event.target.value)}
          onKeyDown={event => event.key === 'Enter' && name.trim() && document.getElementById('create')?.click()} />
        <Button id="create" variant="primary" disabled={!name.trim() || action.busy}
          onClick={() => action.run(async () => { const project = await createProject(name.trim()); navigate(`/p/${project.id}`) })}>
          新建项目
        </Button>
        <FileButton accept={ACCEPT.zip} onFile={file => action.run(async () => { await importProject(file); await refresh() })}>导入项目包</FileButton>
      </div>
      <ErrorNote>{action.error}</ErrorNote>

      {projects.length === 0 ? (
        <p className="py-16 text-center text-sm text-zinc-400">还没有项目。项目只保存在当前浏览器里，换机器请用项目包导入导出。</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {projects.map(project => (
            <li key={project.id} className="group overflow-hidden rounded-xl border border-zinc-200 bg-white">
              <Link to={`/p/${project.id}`} className="block">
                <div className="aspect-[4/3] bg-zinc-100">
                  {covers[project.id] && <img src={covers[project.id]} alt="" className="h-full w-full object-cover" />}
                </div>
                <div className="p-3">
                  <p className="truncate font-medium">{project.name}</p>
                  <p className="text-xs text-zinc-400">{new Date(project.updatedAt).toLocaleString()}</p>
                </div>
              </Link>
              <div className="flex justify-end px-3 pb-3">
                <Button variant="ghost" className="px-2 py-0.5 text-xs text-red-500"
                  onClick={() => confirm(`删除项目「${project.name}」？素材和构建结果都会删掉，无法恢复。`) && action.run(async () => { await db.deleteProject(project.id); await refresh() })}>
                  删除
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
