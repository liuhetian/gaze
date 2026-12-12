import { useState } from 'react'
import { AtlasFrame } from '../components/AtlasFrame'
import { useAtlasMessages, useBuild } from '../components/hooks'
import { Button, ErrorNote, Field, inputClass, Note, Section, useAction } from '../components/ui'
import { applyDensify, applyDisabled, splitLabels } from '../core/plan'
import type { StepProps } from '../pages/ProjectPage'
import { zipAtlas } from '../store/archive'
import { buildOrbit, commitPlan } from '../store/pipeline'
import { useProject } from '../store/project'
import type { IdleSettings } from '../store/types'
import { download } from '../util'

export function OrbitPreviewStep({ go }: StepProps) {
  const project = useProject(state => state.project)!
  const build = useBuild(project.builds.orbit)
  return (
    <div className="flex h-full gap-3 p-3">
      <div className="min-w-0 flex-1 overflow-hidden rounded-xl border border-zinc-200 bg-white">
        <AtlasFrame files={build?.files ?? null} />
      </div>
      <aside className="w-[360px] shrink-0 space-y-3 overflow-y-auto">
        {!project.builds.orbit ? <Note tone="warn">还没打包，先在「选帧找圆」里打包。</Note> : (
          <>
            <Note>先看「待机」页的眨眼和呼吸，再看「环转」页：在画面上点一下标「加密」，再点一下改「禁停」。标完在下面应用。</Note>
            <FeedbackPanel />
            <IdlePanel />
            <Revisions />
            <Section title="下一步">
              <div className="flex gap-2">
                <Button className="flex-1" disabled={!build} onClick={async () => build && download(await zipAtlas(build.files), `${project.name}-环转图集.zip`)}>下载环转图集</Button>
                <Button variant="primary" className="flex-1" onClick={() => go('return')}>确认，做回正 →</Button>
              </div>
            </Section>
          </>
        )}
      </aside>
    </div>
  )
}

function FeedbackPanel() {
  const project = useProject(state => state.project)!
  const current = project.plan?.disabled_stops ?? []
  const [marks, setMarks] = useState<{ densify: string[]; disabled_stops: string[] }>({ densify: [], disabled_stops: current })
  const [notes, setNotes] = useState<string[]>([])
  const action = useAction()
  useAtlasMessages({ 'gaze:feedback': data => setMarks(data.config) })
  const { outer, inner } = splitLabels(marks.densify)
  const disabledChanged = [...marks.disabled_stops].sort().join() !== [...current].sort().join()
  const pending = outer.length > 0 || disabledChanged

  const apply = () => action.run(async () => {
    let plan = project.plan!
    const result: string[] = []
    if (outer.length) {
      const densified = applyDensify(plan, outer, project.orbitMeta?.motion ?? [])
      plan = densified.plan
      result.push(...densified.notes)
    }
    if (disabledChanged) plan = applyDisabled(plan, marks.disabled_stops)
    if (inner.length) result.push(`回正路线（${inner.join('、')}）的加密在「最终图集」里处理：改成 5 张或手动换帧`)
    const summary = [outer.length && `加密 ${outer.join('、')}`, disabledChanged && `禁停 ${marks.disabled_stops.join('、') || '清空'}`].filter(Boolean).join('；')
    await commitPlan(plan, summary)
    setNotes(result)
    setMarks(previous => ({ ...previous, densify: [] }))
  })

  return (
    <Section title="加密和禁停">
      <p className="text-xs text-zinc-500">某段转头不连贯就标加密，每个区间一次只补 1 帧原片帧，不够再加。某个姿态只适合经过（比如正好闭眼）就标禁停。</p>
      <div className="space-y-1 rounded-md bg-zinc-50 p-2 text-sm">
        <p>加密：{marks.densify.length ? marks.densify.join('、') : <span className="text-zinc-400">无</span>}</p>
        <p>禁停：{marks.disabled_stops.length ? marks.disabled_stops.join('、') : <span className="text-zinc-400">无</span>}
          {disabledChanged && <span className="ml-1 text-amber-700">（有改动）</span>}</p>
      </div>
      {notes.length > 0 && <Note>{notes.join('\n')}</Note>}
      <ErrorNote>{action.error}</ErrorNote>
      <Button variant="primary" className="w-full" disabled={!pending || action.busy} onClick={apply}>
        {action.busy ? '正在重新打包…' : pending ? '应用并重新打包' : '没有新的标记'}
      </Button>
    </Section>
  )
}

function IdlePanel() {
  const project = useProject(state => state.project)!
  const update = useProject(state => state.update)
  const [draft, setDraft] = useState<IdleSettings>(project.idle)
  const action = useAction()
  useAtlasMessages({
    'gaze:idle': data => setDraft(previous => ({
      ...previous, amount: data.values.amount, midAmount: data.values.mid_amount, mix: data.values.mix, periodMs: data.values.period_ms,
    })),
  })
  const changed = JSON.stringify(draft) !== JSON.stringify(project.idle)
  const numbers = (text: string) => (text.trim() ? text.trim().split(/[\s,，]+/).map(Number).filter(Number.isFinite) : null)
  const set = (patch: Partial<IdleSettings>) => setDraft(previous => ({ ...previous, ...patch }))

  return (
    <Section title="待机（眨眼和呼吸）">
      {project.builds.idleError && <Note tone="warn">待机没接上，当前预览不带待机：{project.builds.idleError}</Note>}
      {project.builds.idleLog && (
        <details className="text-xs text-zinc-500"><summary className="cursor-pointer">脚本选中的帧（核对是否与成片相符）</summary>
          <pre className="mt-1 whitespace-pre-wrap">{project.builds.idleLog.join('\n')}</pre>
        </details>
      )}
      <p className="text-xs text-zinc-500">在预览的待机页拖滑条调幅度、概率和周期，数值会自动同步到这里。</p>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <label className="flex items-center gap-1"><input type="checkbox" checked={draft.enabled} onChange={e => set({ enabled: e.target.checked })} />接入待机</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={!draft.noBlink} onChange={e => set({ noBlink: !e.target.checked })} />眨眼</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={!draft.noBreath} onChange={e => set({ noBreath: !e.target.checked })} />呼吸</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={!draft.noDeep} onChange={e => set({ noDeep: !e.target.checked })} />深呼吸</label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="浅呼吸幅度"><input className={inputClass} value={draft.amount ?? ''} placeholder="自动" onChange={e => set({ amount: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        <Field label="周期 毫秒"><input className={inputClass} value={draft.periodMs ?? ''} placeholder="自动" onChange={e => set({ periodMs: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        <Field label="中等幅度"><input className={inputClass} value={draft.midAmount ?? ''} placeholder="0.5" onChange={e => set({ midAmount: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        <Field label="概率 深/中"><input className={inputClass} value={draft.mix?.join(' ') ?? ''} placeholder="0.1 0.3"
          onChange={e => { const list = numbers(e.target.value); set({ mix: list?.length === 2 ? [list[0], list[1]] : null }) }} /></Field>
        <Field label="吸气到顶帧号"><input className={inputClass} value={draft.peak ?? ''} placeholder="自动" onChange={e => set({ peak: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        <Field label="眨眼帧号"><input className={inputClass} defaultValue={draft.blink?.join(' ') ?? ''} placeholder="自动" onBlur={e => set({ blink: numbers(e.target.value) })} /></Field>
      </div>
      <ErrorNote>{action.error}</ErrorNote>
      <Button className="w-full" disabled={!changed || action.busy}
        onClick={() => action.run(async () => { await update(p => { p.idle = draft }); await buildOrbit() })}>
        {action.busy ? '正在重新接入待机…' : changed ? '应用待机参数' : '参数没有改动'}
      </Button>
    </Section>
  )
}

function Revisions() {
  const project = useProject(state => state.project)!
  const action = useAction()
  if (project.revisions.length < 2) return null
  return (
    <Section title="打包版本">
      <ErrorNote>{action.error}</ErrorNote>
      <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
        {project.revisions.map((revision, index) => (
          <li key={revision.at} className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-zinc-50">
            <span className="min-w-0 flex-1 truncate" title={revision.note}>{revision.note}</span>
            <span className="shrink-0 text-xs text-zinc-400">{new Date(revision.at).toLocaleTimeString()}</span>
            {index > 0 && (
              <Button variant="ghost" className="shrink-0 px-1.5 py-0.5 text-xs" disabled={action.busy}
                onClick={() => confirm('回到这个版本？会重新打包（有缓存时很快）。') && action.run(() => commitPlan(revision.plan, `回到 ${new Date(revision.at).toLocaleTimeString()} 的版本`))}>
                回到此版
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Section>
  )
}
