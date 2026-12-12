import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { EngineBar } from '../components/EngineBar'
import { Button, useAction } from '../components/ui'
import { FinalStep } from '../features/FinalStep'
import { FrontStep } from '../features/FrontStep'
import { OrbitPreviewStep } from '../features/OrbitPreviewStep'
import { OrbitVideoStep } from '../features/OrbitVideoStep'
import { PickerStep } from '../features/PickerStep'
import { ReturnStep } from '../features/ReturnStep'
import { exportProject } from '../store/archive'
import { projectSize } from '../store/db'
import { boardsFresh, pruneBuilds } from '../store/pipeline'
import { useProject } from '../store/project'
import type { Project } from '../store/types'
import { download, formatBytes } from '../util'

const STEPS = [
  { key: 'front', title: '平视图', done: (p: Project) => !!p.files['front.png'], Component: FrontStep },
  { key: 'orbit', title: '环转视频', done: (p: Project) => !!p.orbitMeta, Component: OrbitVideoStep },
  { key: 'pick', title: '选帧找圆', done: (p: Project) => !!p.plan, Component: PickerStep },
  { key: 'preview', title: '环转预览', done: (p: Project) => !!p.builds.orbit, Component: OrbitPreviewStep },
  { key: 'return', title: '回正视频', done: (p: Project) => !!p.returnMeta && boardsFresh(p), Component: ReturnStep },
  { key: 'final', title: '最终图集', done: (p: Project) => !!p.builds.final, Component: FinalStep },
] as const

export default function ProjectPage() {
  const { projectId, step } = useParams()
  const navigate = useNavigate()
  const project = useProject(state => state.project)
  const load = useProject(state => state.load)
  const [missing, setMissing] = useState(false)
  const [size, setSize] = useState<number | null>(null)
  const action = useAction()

  useEffect(() => {
    setMissing(false)
    load(projectId!).then(found => setMissing(!found))
  }, [projectId, load])
  useEffect(() => {
    if (project && project.id === projectId) projectSize(project.id).then(setSize)
  }, [project?.id, project?.updatedAt, projectId])
  // 网址没带步骤时，打开项目定位到第一个没完成的步骤，只定位这一次，之后不随完成状态跳走
  const loaded = !!project && project.id === projectId
  useEffect(() => {
    if (!loaded || step) return
    const first = STEPS.find(item => !item.done(useProject.getState().project!))?.key ?? 'final'
    navigate(`/p/${projectId}/${first}`, { replace: true })
  }, [loaded, step, projectId, navigate])

  if (missing) return <div className="p-10 text-center text-sm text-zinc-500">项目不存在。<Link className="text-indigo-600" to="/">返回项目列表</Link></div>
  if (!project || project.id !== projectId) return <div className="p-10 text-center text-sm text-zinc-400">加载中…</div>

  const firstOpen = STEPS.find(item => !item.done(project))?.key ?? 'final'
  const current = STEPS.find(item => item.key === step) ?? STEPS.find(item => item.key === firstOpen)!
  const go = (key: string) => navigate(`/p/${project.id}/${key}`)

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-4 border-b border-zinc-200 bg-white px-4 py-2">
        <Link to="/" className="text-sm text-zinc-500 hover:text-zinc-800">← 项目</Link>
        <h1 className="font-semibold">{project.name}</h1>
        <nav className="flex gap-1">
          {STEPS.map((item, index) => (
            <button key={item.key} type="button" onClick={() => go(item.key)}
              className={`rounded-md px-3 py-1 text-sm ${item.key === current.key ? 'bg-indigo-600 text-white' : 'text-zinc-600 hover:bg-zinc-100'}`}>
              <span className={item.done(project) && item.key !== current.key ? 'text-emerald-600' : ''}>{item.done(project) ? '✓' : index + 1}</span> {item.title}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <EngineBar />
          <span className="text-xs text-zinc-400" title="这个项目在浏览器里占用的空间">{size != null && formatBytes(size)}</span>
          <Button variant="ghost" className="text-xs" disabled={action.busy}
            onClick={() => action.run(async () => { const n = await pruneBuilds(); setSize(await projectSize(project.id)); alert(`清掉了 ${n} 个不再使用的构建结果`) })}>清理</Button>
          <Button className="text-xs" disabled={action.busy}
            onClick={() => action.run(async () => download(await exportProject(project), `${project.name}.gaze-project.zip`))}>
            {action.busy ? '处理中…' : '导出项目包'}
          </Button>
        </div>
      </header>
      {action.error && <p className="bg-red-50 px-4 py-1 text-sm text-red-700">{action.error}</p>}
      <main className="min-h-0 flex-1 overflow-auto">
        <current.Component key={current.key} go={go} />
      </main>
    </div>
  )
}

export interface StepProps { go: (step: string) => void }
