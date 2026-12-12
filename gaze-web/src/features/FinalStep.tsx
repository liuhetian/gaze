import { useEffect, useState } from 'react'
import { AtlasFrame } from '../components/AtlasFrame'
import { useFrames } from '../components/frames'
import { FrameView } from '../components/FrameView'
import { useBuild } from '../components/hooks'
import { Timeline } from '../components/Timeline'
import { DirIcon, Download, ExternalLink, Package } from '../components/icons'
import { Button, Checkbox, Disclosure, ErrorNote, Field, inputClass, Note, Radio, Section, useAction } from '../components/ui'
import { makeAtlasPage } from '../core/atlasPage'
import { DIRECTIONS } from '../core/motion'
import { zipAtlas } from '../store/archive'
import { boardsFresh, buildFinal, finalOutdated } from '../store/pipeline'
import { useProject } from '../store/project'
import type { FinalSettings } from '../store/types'
import type { StepProps } from '../pages/ProjectPage'
import { download } from '../util'
import { NAMES } from './PickerStep'

export function FinalStep(_: StepProps) {
  const project = useProject(state => state.project)!
  const build = useBuild(project.builds.final)
  const action = useAction()
  const ready = !!project.returnMeta && boardsFresh(project)
  const outdated = finalOutdated(project)

  const open = async () => {
    if (!build) return
    const page = await makeAtlasPage(build.files, { view: true })
    window.open(page.url, '_blank')
  }

  return (
    <div className="flex h-full gap-4 p-4">
      <div className="min-w-0 flex-1 overflow-hidden rounded-card border border-line bg-surface shadow-card">
        {build ? <AtlasFrame files={build.files} /> : (
          <div className="grid h-full place-items-center p-6 text-center">
            <div className="space-y-3">
              <div className="mx-auto grid size-14 place-items-center rounded-full bg-accent-soft text-accent"><Package size={26} /></div>
              <p className="text-sm text-muted">{ready ? '设置好右侧参数后点「构建最终图集」' : '先在上一步上传回正视频'}</p>
            </div>
          </div>
        )}
      </div>
      <aside className="w-[380px] shrink-0 space-y-3 overflow-y-auto pb-1">
        {!ready && <Note tone="warn">需要和当前环转图集对得上的回正视频。</Note>}
        {outdated && <Note tone="warn">环转图集或回正参数改过，最终图集需要重新构建。</Note>}
        <SettingsPanel disabled={!ready} />
        {project.builds.matteError && <Note tone="warn">抠图失败，当前结果没有抠图：{project.builds.matteError}</Note>}
        <ErrorNote>{action.error}</ErrorNote>
        <Button variant="primary" className="w-full" disabled={!ready || action.busy} onClick={() => action.run(() => buildFinal())}>
          {action.busy ? '正在构建（回正约半分钟，抠图更久）…' : '构建最终图集'}
        </Button>
        {build && (
          <Section title="交付">
            <Note>请在回正页试用转出和回正，再回到待机页看一眼呼吸和眨眼。回正路线不连贯时，在画面上标加密，然后改成每方向 5 张或手动换帧。</Note>
            <UsedFrames files={build.files} />
            <div className="flex gap-2">
              <Button className="flex-1" icon={<ExternalLink size={15} />} onClick={open}>新窗口看展示模式</Button>
              <Button variant="primary" className="flex-1" icon={<Download size={15} />} onClick={async () => download(await zipAtlas(build.files), `${project.name}-gaze-atlas.zip`)}>下载最终图集</Button>
            </div>
            <p className="text-xs leading-relaxed text-faint">zip 解压后的 gaze-atlas/ 放到任意静态服务器上即可访问，index.html 是网页本身。</p>
          </Section>
        )}
        <ReturnFrames />
      </aside>
    </div>
  )
}

function SettingsPanel({ disabled }: { disabled: boolean }) {
  const project = useProject(state => state.project)!
  const update = useProject(state => state.update)
  const settings = project.final
  const set = (change: (draft: FinalSettings) => void) => update(draft => change(draft.final))
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(DIRECTIONS.map(direction => [direction, settings.frames[direction]?.join(' ') ?? ''])))

  return (
    <Section title="回正与抠图">
      <fieldset disabled={disabled} className="space-y-3">
        <div className="flex items-center gap-4 text-sm text-ink-2">
          每个方向取
          {([3, 5] as const).map(count => (
            <Radio key={count} name="return-count" checked={settings.count === count} onChange={() => set(draft => { draft.count = count })}>{count} 张</Radio>
          ))}
        </div>
        <Disclosure summary="手动指定回正帧（可选）">
          <p className="mb-2.5 text-xs leading-relaxed text-muted">填 {settings.count} 个递增的零基帧号，空格分隔，留空用自动选的。帧号可在下方「回正视频逐帧」里查。</p>
          <div className="grid grid-cols-2 gap-2">
            {DIRECTIONS.map(direction => (
              <Field key={direction} label={<><DirIcon slot={direction} size={12} />{NAMES[direction]}</>}>
                <input className={inputClass} value={texts[direction]} placeholder="自动"
                  onChange={event => setTexts(previous => ({ ...previous, [direction]: event.target.value }))}
                  onBlur={event => {
                    const list = event.target.value.trim() ? event.target.value.trim().split(/[\s,，]+/).map(Number) : []
                    set(draft => { draft.frames[direction] = list.every(Number.isInteger) ? list : [] })
                  }} />
              </Field>
            ))}
          </div>
        </Disclosure>
        <div className="space-y-2 border-t border-line/70 pt-3">
          <Checkbox checked={settings.matte.enabled} onChange={event => set(draft => { draft.matte.enabled = event.target.checked })}>
            抠图（统一背景色）
          </Checkbox>
          <p className="text-xs leading-relaxed text-muted">背景能看出斑驳花纹、各姿态之间底色有跳变，或网页背景想用花纹时才做。展示模式左下角的「花纹强度」在 1 以下时一般不用做。</p>
          {settings.matte.enabled && (
            <div className="grid grid-cols-3 gap-2">
              <Field label="near"><input className={inputClass} placeholder="自动" value={settings.matte.near ?? ''} onChange={e => set(d => { d.matte.near = e.target.value === '' ? null : Number(e.target.value) })} /></Field>
              <Field label="far"><input className={inputClass} placeholder="自动" value={settings.matte.far ?? ''} onChange={e => set(d => { d.matte.far = e.target.value === '' ? null : Number(e.target.value) })} /></Field>
              <Field label="背景色"><input className={inputClass} placeholder="自动" value={settings.matte.color} onChange={e => set(d => { d.matte.color = e.target.value })} /></Field>
            </div>
          )}
        </div>
      </fieldset>
    </Section>
  )
}

/** 从最终图集的 poses/frames.json 读出每个方向实际用的回正帧。 */
function UsedFrames({ files }: { files: Record<string, Blob> }) {
  const [used, setUsed] = useState<Record<string, number[]>>({})
  useEffect(() => {
    const record = files['poses/frames.json']
    if (!record) return
    record.text().then(text => {
      const frames = JSON.parse(text).frames ?? {}
      const result: Record<string, number[]> = {}
      for (const item of Object.values(frames) as { direction?: string; source_frame?: number }[]) {
        if (item.direction && item.source_frame != null) (result[item.direction] ??= []).push(item.source_frame)
      }
      for (const list of Object.values(result)) list.sort((a, b) => a - b)
      setUsed(result)
    })
  }, [files])
  if (!Object.keys(used).length) return null
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-soft/70 px-3 py-2 text-xs tabular-nums text-ink-2">
      {DIRECTIONS.filter(direction => used[direction]).map(direction => (
        <span key={direction} className="flex items-center gap-1"><DirIcon slot={direction} size={12} className="text-muted" />{NAMES[direction]}：{used[direction].join(' / ')}</span>
      ))}
    </div>
  )
}

function ReturnFrames() {
  const project = useProject(state => state.project)!
  const meta = project.returnMeta
  const [current, setCurrent] = useState(0)
  const { frames } = useFrames('return')
  if (!meta) return null
  return (
    <Section title="回正视频逐帧" collapsible defaultOpen={false}>
      {frames ? (
        <div className="space-y-2">
          <FrameView frames={frames} index={current} canvasSize={meta.canvas} />
          <Timeline count={meta.count} times={meta.times} previews={frames.previews} current={current} onScrub={setCurrent} pins={[]} />
        </div>
      ) : <p className="text-xs text-faint">载入中…</p>}
    </Section>
  )
}
