import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { EngineBar } from '../components/EngineBar'
import { ExternalLink, Eye, FolderOpen, ImageIcon, Plus, Trash } from '../components/icons'
import { ACCEPT, Button, confirmDialog, ErrorNote, FileButton, inputClass, useAction } from '../components/ui'
import { importProject } from '../store/archive'
import * as db from '../store/db'
import { createProject } from '../store/project'
import type { Project } from '../store/types'
import { STEP_META } from './steps'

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

  const remove = async (project: Project) => {
    const ok = await confirmDialog({ title: `删除项目「${project.name}」？`, body: '素材和构建结果都会删掉，无法恢复。', confirm: '删除', danger: true })
    if (ok) action.run(async () => { await db.deleteProject(project.id); await refresh() })
  }

  return (
    <div className="min-h-full bg-[radial-gradient(ellipse_80%_50%_at_50%_-10%,#ebe4fb_0%,transparent_70%)]">
      <div className="mx-auto max-w-6xl space-y-10 px-6 py-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-accent text-white shadow-lg shadow-accent/30">
              <Eye size={20} />
            </div>
            <span className="text-lg font-semibold tracking-tight">Gaze Web</span>
          </div>
          <EngineBar />
        </header>

        <section className="grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <div className="space-y-6">
            <div className="space-y-3">
              <h1 className="text-3xl font-semibold leading-tight tracking-tight">Gaze Web · 视线跟随工作台</h1>
              <p className="text-[15px] leading-relaxed text-muted">纯前端：素材和计算都在这个浏览器里，不上传到任何服务器。</p>
            </div>
            <ol className="flex flex-wrap gap-2">
              {STEP_META.map((step, index) => (
                <li key={step.key} className="flex items-center gap-1.5 rounded-full border border-line bg-surface/80 py-1 pl-1 pr-3 text-xs text-ink-2">
                  <span className="grid size-5 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">{index + 1}</span>
                  {step.title}
                </li>
              ))}
            </ol>
            <div className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card">
              <div className="flex gap-2">
                <input className={`${inputClass} h-9 flex-1`} placeholder="新项目名称，例如角色名" value={name}
                  onChange={event => setName(event.target.value)}
                  onKeyDown={event => event.key === 'Enter' && name.trim() && document.getElementById('create')?.click()} />
                <Button id="create" variant="primary" icon={<Plus />} disabled={!name.trim() || action.busy}
                  onClick={() => action.run(async () => { const project = await createProject(name.trim()); navigate(`/p/${project.id}`) })}>
                  新建项目
                </Button>
              </div>
              <FileButton accept={ACCEPT.zip} icon={<FolderOpen />} variant="ghost" size="sm"
                onFile={file => action.run(async () => { await importProject(file); await refresh() })}>导入项目包</FileButton>
            </div>
            <ErrorNote>{action.error}</ErrorNote>
          </div>

          <Showcase />
        </section>

        {projects.length === 0 ? (
          <div className="grid place-items-center rounded-card border-2 border-dashed border-line-strong bg-surface/60 px-6 py-20 text-center">
            <div className="space-y-3">
              <div className="mx-auto grid size-14 place-items-center rounded-full bg-accent-soft text-accent"><ImageIcon size={26} /></div>
              <p className="text-sm text-muted">还没有项目。项目只保存在当前浏览器里，换机器请用项目包导入导出。</p>
            </div>
          </div>
        ) : (
          <section className="space-y-3">
            <h2 className="text-sm font-medium text-muted">全部项目 <span className="text-faint">{projects.length}</span></h2>
            <ul className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4">
              {projects.map(project => {
                const done = STEP_META.filter(step => step.done(project)).length
                return (
                  <li key={project.id}
                    className="group relative overflow-hidden rounded-card border border-line bg-surface shadow-card transition-all hover:-translate-y-0.5 hover:border-accent-line hover:shadow-pop">
                    <Link to={`/p/${project.id}`} className="block">
                      <div className="grid aspect-[4/3] place-items-center overflow-hidden bg-soft">
                        {covers[project.id]
                          ? <img src={covers[project.id]} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                          : <ImageIcon size={28} className="text-line-strong" />}
                      </div>
                      <div className="space-y-2 p-3.5">
                        <div>
                          <p className="truncate font-medium">{project.name}</p>
                          <p className="text-xs text-faint">{new Date(project.updatedAt).toLocaleString()}</p>
                        </div>
                        <div className="flex items-center gap-2" title={`已完成 ${done} / ${STEP_META.length} 步`}>
                          <div className="h-1 flex-1 overflow-hidden rounded-full bg-soft-2">
                            <div className={`h-full rounded-full ${done === STEP_META.length ? 'bg-ok' : 'bg-accent'}`} style={{ width: `${(done / STEP_META.length) * 100}%` }} />
                          </div>
                          <span className="text-[11px] tabular-nums text-muted">{done}/{STEP_META.length}</span>
                        </div>
                      </div>
                    </Link>
                    <button type="button" title="删除项目" aria-label={`删除项目「${project.name}」`} onClick={() => remove(project)}
                      className="absolute right-2 top-2 grid size-8 place-items-center rounded-lg bg-surface/90 text-muted opacity-0 shadow-card backdrop-blur transition-all hover:bg-danger-soft hover:text-danger focus-visible:opacity-100 group-hover:opacity-100">
                      <Trash size={15} />
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}

/** 首页示例：public/showcase/ 是 test3 做出的最终图集，用展示模式嵌进来。 */
const SHOWCASE = './showcase/index.html#view'

function Showcase() {
  const [shown, setShown] = useState(false)
  // 首页只看效果：藏掉展示模式自带的「调试」切换和左下角背景统计面板（同源页面，可以直接加样式）
  const tidy = (frame: HTMLIFrameElement) => {
    try {
      const style = frame.contentDocument!.createElement('style')
      style.textContent = '#mode-toggle, #view-panel { display: none !important; }'
      frame.contentDocument!.head.append(style)
    } catch { /* 拿不到文档时保持原样 */ }
    setShown(true)
  }
  return (
    <figure className="overflow-hidden rounded-[20px] border border-line bg-surface shadow-pop">
      <div className="aspect-[4/3] bg-soft">
        <iframe src={SHOWCASE} title="示例成品" onLoad={event => tidy(event.currentTarget)}
          className={`h-full w-full border-0 transition-opacity duration-500 ${shown ? 'opacity-100' : 'opacity-0'}`} />
      </div>
      <figcaption className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5">
        <span className="flex items-center gap-2 text-sm">
          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">示例成品</span>
          <span className="text-muted">在画面上移动鼠标，看目光跟随</span>
        </span>
        <a href={SHOWCASE} target="_blank" rel="noreferrer"
          className="flex shrink-0 items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-accent">
          新窗口打开<ExternalLink size={13} />
        </a>
      </figcaption>
    </figure>
  )
}
