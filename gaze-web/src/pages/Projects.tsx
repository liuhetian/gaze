import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { EngineBar } from '../components/EngineBar'
import { ArrowRight, ChevronRight, ExternalLink, Eye, FolderOpen, ImageIcon, Plus, Trash } from '../components/icons'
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
  const workbench = useRef<HTMLElement>(null)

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
    <div className="min-h-full">
      <Splash onEnter={() => workbench.current?.scrollIntoView({ behavior: 'smooth' })} />

      <section ref={workbench} id="workbench" className="mx-auto min-h-dvh max-w-6xl space-y-8 px-6 py-12">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight">Gaze Web · 视线跟随工作台</h1>
            <p className="text-sm text-muted">纯前端：素材和计算都在这个浏览器里，不上传到任何服务器。</p>
          </div>
          <EngineBar />
        </header>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-4 rounded-card border border-line bg-surface p-4 shadow-card">
          <div className="flex min-w-[320px] flex-1 gap-2">
            <input className={`${inputClass} h-9 flex-1`} placeholder="新项目名称，例如角色名" value={name}
              onChange={event => setName(event.target.value)}
              onKeyDown={event => event.key === 'Enter' && name.trim() && document.getElementById('create')?.click()} />
            <Button id="create" variant="primary" icon={<Plus />} disabled={!name.trim() || action.busy}
              onClick={() => action.run(async () => { const project = await createProject(name.trim()); navigate(`/p/${project.id}`) })}>
              新建项目
            </Button>
            <FileButton accept={ACCEPT.zip} icon={<FolderOpen />} variant="ghost"
              onFile={file => action.run(async () => { await importProject(file); await refresh() })}>导入项目包</FileButton>
          </div>
          <ol className="flex flex-wrap items-center gap-1 text-xs text-muted">
            {STEP_META.map((step, index) => (
              <li key={step.key} className="flex items-center gap-1">
                {index > 0 && <ChevronRight size={12} className="text-line-strong" />}
                <span className="grid size-4 place-items-center rounded-full bg-accent-soft text-[10px] font-semibold text-accent">{index + 1}</span>
                {step.title}
              </li>
            ))}
          </ol>
        </div>
        <ErrorNote>{action.error}</ErrorNote>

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
      </section>
    </div>
  )
}

// ---------- 开屏 ----------

/** 开屏角色：public/showcase/ 下每个目录是一份最终图集，用展示模式全屏嵌入。 */
const CHARACTERS = [
  { key: 'test3', label: 'test3' },
  { key: 'test1', label: 'test1' },
] as const
type CharacterKey = typeof CHARACTERS[number]['key']
const STORAGE_KEY = 'gaze:splash'
const pageOf = (key: CharacterKey) => `./showcase/${key}/index.html#view`

function Splash({ onEnter }: { onEnter: () => void }) {
  const [current, setCurrent] = useState<CharacterKey>(() => {
    const saved = localStorage.getItem(STORAGE_KEY)
    return CHARACTERS.find(item => item.key === saved)?.key ?? CHARACTERS[0].key
  })
  const [shown, setShown] = useState(false)
  const pick = (key: CharacterKey) => {
    if (key === current) return
    setShown(false)
    setCurrent(key)
    localStorage.setItem(STORAGE_KEY, key)
  }
  // 开屏只看效果：藏掉展示模式自带的「调试」切换和左下角背景统计面板（同源页面，可以直接加样式）
  const tidy = (frame: HTMLIFrameElement) => {
    try {
      const style = frame.contentDocument!.createElement('style')
      style.textContent = '#mode-toggle, #view-panel { display: none !important; }'
      frame.contentDocument!.head.append(style)
    } catch { /* 拿不到文档时保持原样 */ }
    setShown(true)
  }

  return (
    <section className="relative h-dvh min-h-[560px] overflow-hidden bg-[#c6c6dc]">
      <iframe key={current} src={pageOf(current)} title="示例成品" onLoad={event => tidy(event.currentTarget)}
        className={`absolute inset-0 h-full w-full border-0 transition-opacity duration-500 ${shown ? 'opacity-100' : 'opacity-0'}`} />

      {/* 浮在画面上的控件。容器不接收指针，鼠标在空白处时画面照常跟随 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-4 p-5">
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-white/70 py-1.5 pl-1.5 pr-4 shadow-card backdrop-blur-md">
          <span className="grid size-8 place-items-center rounded-full bg-accent text-white"><Eye size={17} /></span>
          <span className="text-[15px] font-semibold tracking-tight">Gaze Web</span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-white/70 p-1 shadow-card backdrop-blur-md" role="group" aria-label="切换开屏角色">
          {CHARACTERS.map(item => (
            <button key={item.key} type="button" onClick={() => pick(item.key)} aria-pressed={current === item.key}
              className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-3.5 text-sm font-medium transition-all ${
                current === item.key ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:bg-white/60'}`}>
              <img src={`./showcase/${item.key}/assets/neutral.webp`} alt=""
                className={`size-7 rounded-full object-cover object-top ring-2 transition-all ${current === item.key ? 'ring-accent' : 'ring-transparent grayscale-[40%]'}`} />
              {item.label}
            </button>
          ))}
          <a href={pageOf(current)} target="_blank" rel="noreferrer" title="新窗口打开" aria-label="新窗口打开"
            className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-white/60 hover:text-accent">
            <ExternalLink size={15} />
          </a>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 p-8">
        <p className="rounded-full bg-white/60 px-3.5 py-1 text-xs text-ink-2 backdrop-blur-md">在画面上移动鼠标，看目光跟随</p>
        <Button variant="primary" className="pointer-events-auto rounded-full px-5 shadow-lg" iconRight={<ArrowRight size={15} className="rotate-90" />} onClick={onEnter}>
          进入工作台
        </Button>
      </div>
    </section>
  )
}
