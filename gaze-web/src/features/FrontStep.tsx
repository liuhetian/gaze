import { useEffect, useState } from 'react'
import { useStoredFile } from '../components/hooks'
import { ArrowRight, Sparkles, Upload } from '../components/icons'
import { ACCEPT, Button, DropZone, EmptyImage, ErrorNote, Field, FileButton, inputClass, Note, PromptCard, Section, Segmented, Select, Slider, useAction, useObjectURL } from '../components/ui'
import { PROMPTS } from '../core/prompts'
import type { StepProps } from '../pages/ProjectPage'
import { composeFront, makeFraming, saveFile } from '../store/pipeline'
import { useProject } from '../store/project'
import type { ComposeOptions } from '../store/types'

export const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{\{(.+?)\}\}/g, (match, key: string) => values[key.trim()] ?? match)

const RATIOS = ['4:3', '3:4', '16:9', '9:16', '1:1']

export function FrontStep({ go }: StepProps) {
  const project = useProject(state => state.project)!
  const update = useProject(state => state.update)
  const source = useStoredFile('source.png')
  const bust = useStoredFile('bust.png')
  const front = useStoredFile('front.png')
  const framing = useStoredFile('framing.png')
  const action = useAction()
  const method = project.front.method

  const upload = (name: string) => (file: File) => action.run(() => saveFile(name, file))

  return (
    <div className="mx-auto grid max-w-6xl items-start gap-5 p-6 lg:grid-cols-[1fr_400px]">
      <div className="space-y-5">
        <Section title="① 角色原图">
          <DropZone accept={ACCEPT.image} onFile={upload('source.png')} what="角色原图" className="flex items-start gap-4">
            <ImageBox blob={source} label="拖入或点右边上传" className="w-48 shrink-0" />
            <div className="space-y-3 text-sm leading-relaxed text-ink-2">
              <p>上传角色参考图。它只作为生图的图1，下面的提示词会用到。可以直接把图片拖到这一块。</p>
              <FileButton accept={ACCEPT.image} icon={<Upload size={15} />} variant={source ? 'default' : 'primary'} onFile={upload('source.png')}>{source ? '更换原图' : '上传原图'}</FileButton>
            </div>
          </DropZone>
        </Section>

        <Section title="② 生成平视图" actions={
          <Segmented size="sm" value={method} onChange={value => update(draft => { draft.front.method = value })}
            options={[{ value: 'transparent', label: '透明底 + 合成（推荐）' }, { value: 'solid', label: '直接纯色背景' }]} />
        }>
          {method === 'transparent' ? (
            <>
              <Note>生成工具支持透明背景时用这种做法：把原图作为图1，用下面的提示词生成透明底半身像，再在右侧合成到纯色画布上。生成时不用管画幅和留白。</Note>
              <PromptCard title="透明底半身像提示词" text={PROMPTS.bustTransparent} />
              <DropZone accept={ACCEPT.png} onFile={upload('bust.png')} what="透明底半身像" className="flex items-start gap-4">
                <ImageBox blob={bust} label="拖入或点右边上传" className="w-48 shrink-0" checker />
                <div className="space-y-3 text-sm leading-relaxed text-ink-2">
                  <p>上传生成好的透明底 PNG，也可以直接拖到这一块。没有透明通道，或透明区域里残留原背景，说明工具没真正输出透明底，请改用「直接纯色背景」。</p>
                  <FileButton accept={ACCEPT.png} icon={<Upload size={15} />} variant={bust ? 'default' : 'primary'} onFile={upload('bust.png')}>{bust ? '更换半身像' : '上传半身像'}</FileButton>
                </div>
              </DropZone>
            </>
          ) : (
            <SolidMethod framing={framing} />
          )}
        </Section>

        <Section title={<><Sparkles size={15} className="text-accent" />可选 · 3D 质感重绘</>} collapsible defaultOpen={false}>
          <RedrawPrompt />
        </Section>
      </div>

      <div className="space-y-5 lg:sticky lg:top-6">
        {method === 'transparent' && <ComposePanel disabled={!bust} />}
        <Section title="平视图" actions={<FileButton accept={ACCEPT.image} size="sm" icon={<Upload size={14} />} onFile={upload('front.png')}>直接上传成品</FileButton>}>
          <DropZone accept={ACCEPT.image} onFile={upload('front.png')} what="平视图成品">
            <ImageBox blob={front} label="还没有平视图（已有成品可以直接拖进来）" />
          </DropZone>
          {front && <BackgroundCheck blob={front} />}
          {project.front.report && method === 'transparent' && <Note>{project.front.report.join('\n')}</Note>}
          <ErrorNote>{action.error}</ErrorNote>
          <Button variant="primary" className="w-full" iconRight={<ArrowRight size={15} />} disabled={!front} onClick={() => go('orbit')}>平视图确认，下一步：环转视频</Button>
        </Section>
      </div>
    </div>
  )
}

function SolidMethod({ framing }: { framing: Blob | null }) {
  const project = useProject(state => state.project)!
  const update = useProject(state => state.update)
  const action = useAction()
  const { ratio, background } = project.front.framing
  const prompt = fill(PROMPTS.frontSolid, { 所选宽高比: ratio, 所选背景色: background })
  return (
    <div className="space-y-3">
      <Note>原图作图1、构图参考图作图2，随提示词一起交给生成工具，直接生成纯色背景的成品，然后在右侧「直接上传成品」。</Note>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="画幅">
          <Select className="w-28" value={ratio} onChange={event => update(draft => { draft.front.framing.ratio = event.target.value })}>
            {RATIOS.map(value => <option key={value}>{value}</option>)}
          </Select>
        </Field>
        <Field label="背景色">
          <input className={inputClass} value={background} onChange={event => update(draft => { draft.front.framing.background = event.target.value })} />
        </Field>
        <Button disabled={action.busy} onClick={() => action.run(makeFraming)}>{action.busy ? '生成中…' : '生成构图参考图'}</Button>
      </div>
      <ErrorNote>{action.error}</ErrorNote>
      {framing && <ImageBox blob={framing} label="" className="w-64" download="构图参考.png" />}
      <PromptCard title="纯色背景平视图提示词" text={prompt} />
    </div>
  )
}

function ComposePanel({ disabled }: { disabled: boolean }) {
  const project = useProject(state => state.project)!
  const update = useProject(state => state.update)
  const action = useAction()
  const options = project.front.compose
  const set = (patch: Partial<ComposeOptions>) => update(draft => { Object.assign(draft.front.compose, patch) })
  const slider = (key: 'top' | 'width' | 'shiftX', label: string, min: number, max: number, hint: string) => (
    <Field label={`${label}：${options[key].toFixed(2)}`} hint={hint}>
      <Slider min={min} max={max} step={0.01} value={options[key]} onChange={value => set({ [key]: value })} />
    </Field>
  )
  return (
    <Section title="合成到纯色画布">
      <div className="grid grid-cols-2 gap-3">
        <Field label="画幅">
          <Select value={options.ratio} onChange={event => set({ ratio: event.target.value })}>
            {RATIOS.map(value => <option key={value}>{value}</option>)}
          </Select>
        </Field>
        <Field label="底色">
          <div className="flex gap-1.5">
            <input type="color" className="ui-color shrink-0" value={options.background} onChange={event => set({ background: event.target.value.toUpperCase() })} />
            <input className={inputClass} value={options.background} onChange={event => set({ background: event.target.value })} />
          </div>
        </Field>
      </div>
      {slider('top', '顶部留白', 0, 0.4, '头发或头饰最高点上方留白占画高的比例，默认 0.13，要容得下抬头时的头饰')}
      {slider('width', '人物占宽', 0.3, 1, '最宽处占画宽的比例，默认 0.60')}
      {slider('shiftX', '水平偏移', -0.2, 0.2, '默认 0，人物水平居中')}
      <ErrorNote>{action.error}</ErrorNote>
      <Button variant="primary" className="w-full" disabled={disabled || action.busy} onClick={() => action.run(composeFront)}>
        {action.busy ? '合成中…' : '合成平视图'}
      </Button>
    </Section>
  )
}

function RedrawPrompt() {
  const [lock, setLock] = useState('头饰、发饰和服装上的装饰')
  const [enhance, setEnhance] = useState('服装面料和饰品的材质')
  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-ink-2">在纯色背景的平视图上做，重绘沿用输入的纯色背景。重绘好后在右侧「直接上传成品」替换平视图。</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="需要特别锁定的外观细节"><input className={inputClass} value={lock} onChange={event => setLock(event.target.value)} /></Field>
        <Field label="需要特别强化的材质与纹理"><input className={inputClass} value={enhance} onChange={event => setEnhance(event.target.value)} /></Field>
      </div>
      <PromptCard title="重绘提示词" text={fill(PROMPTS.redraw, { 需要特别锁定的外观细节: lock, 需要特别强化的材质与纹理: enhance })} />
    </div>
  )
}

export function ImageBox({ blob, label, className = '', checker = false, download }: { blob: Blob | null; label: string; className?: string; checker?: boolean; download?: string }) {
  const url = useObjectURL(blob)
  if (!url) return <EmptyImage label={label} className={className} />
  const image = (
    <img src={url} alt="" className={`w-full rounded-xl border border-line ${download ? 'transition-shadow hover:shadow-pop' : ''} ${className}`}
      style={checker ? { background: 'repeating-conic-gradient(#ebe8f1 0 25%, #fff 0 50%) 50% / 16px 16px' } : undefined} />
  )
  return download ? <a href={url} download={download} title="点击下载">{image}</a> : image
}

/** 在背景几处取色，看底色是否均匀。 */
function BackgroundCheck({ blob }: { blob: Blob }) {
  const [result, setResult] = useState<{ size: [number, number]; spread: number; mean: string } | null>(null)
  useEffect(() => {
    let alive = true
    createImageBitmap(blob).then(bitmap => {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const context = canvas.getContext('2d', { willReadFrequently: true })!
      context.drawImage(bitmap, 0, 0)
      const points = [[0.03, 0.03], [0.5, 0.02], [0.97, 0.03], [0.03, 0.35], [0.97, 0.35]]
      const samples = points.map(([u, v]) => {
        const x = Math.round(u * (bitmap.width - 1)), y = Math.round(v * (bitmap.height - 1))
        const data = context.getImageData(Math.max(0, x - 4), Math.max(0, y - 4), 9, 9).data
        const sum = [0, 0, 0]
        for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c]
        return sum.map(value => value / (data.length / 4))
      })
      const spread = Math.max(...[0, 1, 2].map(c => Math.max(...samples.map(s => s[c])) - Math.min(...samples.map(s => s[c]))))
      const mean = '#' + [0, 1, 2].map(c => Math.round(samples.reduce((a, s) => a + s[c], 0) / samples.length).toString(16).padStart(2, '0')).join('').toUpperCase()
      if (alive) setResult({ size: [bitmap.width, bitmap.height], spread: Math.round(spread), mean })
    })
    return () => { alive = false }
  }, [blob])
  if (!result) return null
  const ok = result.spread <= 6
  return (
    <Note tone={ok ? 'ok' : 'warn'}>
      画布 {result.size[0]}×{result.size[1]}，背景均值 {result.mean}，五处取样最大差 {result.spread} 个色阶。
      {ok ? '底色均匀。' : '底色不均匀，建议先统一底色再继续。'}
    </Note>
  )
}
