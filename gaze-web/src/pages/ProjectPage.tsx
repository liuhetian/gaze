import { Fragment, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { EngineBar } from '../components/EngineBar'
import { Check, Download, Eraser, HardDrive } from '../components/icons'
import { Button, IconButton, toast, useAction } from '../components/ui'
import { warmUp } from '../engine/client'
import { FinalStep } from '../features/FinalStep'
import { FrontStep } from '../features/FrontStep'
import { OrbitPreviewStep } from '../features/OrbitPreviewStep'
import { OrbitVideoStep } from '../features/OrbitVideoStep'
import { PickerStep } from '../features/PickerStep'
import { ReturnStep } from '../features/ReturnStep'
import { exportProject } from '../store/archive'
import { projectSize } from '../store/db'
import { pruneBuilds } from '../store/pipeline'
import { useProject } from '../store/project'
import { download, formatBytes } from '../util'
import { STEP_META } from './steps'

const COMPONENTS = {
  front: FrontStep, orbit: OrbitVideoStep, pick: PickerStep, preview: OrbitPreviewStep, return: ReturnStep, final: FinalStep,
}
const STEPS = STEP_META.map(item => ({ ...item, Component: COMPONENTS[item.key] }))
/** 从选帧起，接下来的打包、待机、回正、抠图要用 Python。进入这些步骤就在后台加载运行时，前面几步完全不下载。 */
const NEEDS_PYTHON = new Set<string>(['pick', 'preview', 'return', 'final'])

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
  useEffect(() => { if (loaded && step && NEEDS_PYTHON.has(step)) warmUp() }, [loaded, step])

  if (missing) return (
    <div className="grid h-full place-items-center p-10 text-center text-sm text-muted">
      <div className="space-y-3">
        <p>项目不存在。</p>
        <Link className="font-medium text-accent hover:underline" to="/workbench">返回工作台</Link>
      </div>
    </div>
  )
  if (!project || project.id !== projectId) return <div className="grid h-full place-items-center text-sm text-faint">加载中…</div>

  const firstOpen = STEPS.find(item => !item.done(project))?.key ?? 'final'
  const current = STEPS.find(item => item.key === step) ?? STEPS.find(item => item.key === firstOpen)!
  const go = (key: string) => navigate(`/p/${project.id}/${key}`)

  return (
    <div className="flex h-full flex-col">
      <header className="relative z-30 flex h-13 shrink-0 items-center gap-3 border-b border-line bg-surface px-4">
        <h1 className="max-w-44 truncate text-[15px] font-semibold" title={project.name}>{project.name}</h1>
        <span className="h-5 w-px shrink-0 bg-line" />

        <nav className="flex min-w-0 items-center overflow-x-auto">
          {STEPS.map((item, index) => {
            const active = item.key === current.key
            const done = item.done(project)
            return (
              <Fragment key={item.key}>
                {index > 0 && <span className={`mx-0.5 h-px w-3 shrink-0 ${STEPS[index - 1].done(project) ? 'bg-accent/40' : 'bg-line-strong'}`} />}
                <button type="button" onClick={() => go(item.key)} aria-current={active ? 'step' : undefined}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full py-1 pl-1 pr-3 text-[13px] transition-colors ${
                    active ? 'bg-accent-soft font-medium text-accent' : 'text-ink-2 hover:bg-soft hover:text-ink'}`}>
                  <span className={`grid size-5 place-items-center rounded-full text-[11px] font-semibold ${
                    active ? 'bg-accent text-white' : done ? 'bg-ok-soft text-ok' : 'bg-soft-2 text-muted'}`}>
                    {done && !active ? <Check size={12} strokeWidth={3} /> : index + 1}
                  </span>
                  {item.title}
                </button>
              </Fragment>
            )
          })}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <EngineBar />
          <div className="flex items-center rounded-full border border-line pl-2.5 text-xs text-muted" title="这个项目在浏览器里占用的空间">
            <HardDrive size={13} className="mr-1.5 text-faint" />
            <span className="tabular-nums">{size != null ? formatBytes(size) : '—'}</span>
            <IconButton title="清理不再使用的构建结果" className="ml-0.5 size-7 rounded-full" disabled={action.busy}
              onClick={() => action.run(async () => { const n = await pruneBuilds(); setSize(await projectSize(project.id)); toast(`清掉了 ${n} 个不再使用的构建结果`, 'ok') })}>
              <Eraser size={14} />
            </IconButton>
          </div>
          <Button size="sm" className="ml-1 min-h-8" icon={<Download size={14} />} disabled={action.busy}
            onClick={() => action.run(async () => download(await exportProject(project), `${project.name}.gaze-project.zip`))}>
            {action.busy ? '处理中…' : '导出项目包'}
          </Button>
        </div>
      </header>
      {action.error && <p className="border-b border-danger-line bg-danger-soft px-4 py-1.5 text-sm text-danger">{action.error}</p>}
      <div className="min-h-0 flex-1 overflow-auto">
        <current.Component key={current.key} go={go} />
      </div>
    </div>
  )
}

export interface StepProps { go: (step: string) => void }
