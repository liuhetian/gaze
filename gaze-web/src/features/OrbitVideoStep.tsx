import { useStoredFile } from '../components/hooks'
import { ArrowRight, Film, Upload } from '../components/icons'
import { ACCEPT, Button, DropZone, ErrorNote, FileButton, Note, PromptCard, Section, UploadPlaceholder, useAction, useObjectURL } from '../components/ui'
import { PROMPTS } from '../core/prompts'
import type { StepProps } from '../pages/ProjectPage'
import { extractVideo, saveFile } from '../store/pipeline'
import { useProject } from '../store/project'
import { ImageBox } from './FrontStep'

export function OrbitVideoStep({ go }: StepProps) {
  const project = useProject(state => state.project)!
  const front = useStoredFile('front.png')
  const video = useStoredFile('orbit.mp4')
  const videoURL = useObjectURL(video)
  const action = useAction()
  const meta = project.orbitMeta

  const upload = (file: File) => action.run(async () => {
    await saveFile('orbit.mp4', file)
    await extractVideo('orbit')
  })
  const busy = action.busy && '正在处理上一个视频，请稍等'

  return (
    <div className="mx-auto grid max-w-6xl items-start gap-5 p-6 lg:grid-cols-2">
      <Section title="生成环转视频">
        <Note>把平视图<b>同时用作首帧和尾帧</b>，配合下面的提示词生成。默认用 maji 模型，9 秒、4∶3。</Note>
        <div className="flex items-start gap-4">
          <div className="w-56"><ImageBox blob={front} label="还没有平视图" download="首尾帧.png" /></div>
          <p className="pt-1 text-xs leading-relaxed text-muted">点图片下载。首帧和尾帧都用这一张。</p>
        </div>
        <PromptCard title="环转视频提示词" text={PROMPTS.orbit} />
      </Section>

      <Section title="上传成片" actions={
        <FileButton accept={ACCEPT.video} size="sm" icon={<Upload size={14} />} variant={video ? 'default' : 'primary'} disabled={busy} onFile={upload}>
          {video ? '更换视频' : '上传视频'}
        </FileButton>
      }>
        <DropZone accept={ACCEPT.video} onFile={upload} blocked={busy} clickable={!videoURL} what="环转视频">
          {videoURL ? <video src={videoURL} controls loop className="w-full rounded-xl bg-black" /> : (
            <UploadPlaceholder icon={<Film size={22} />}>把环转视频拖到这里，或点击选择</UploadPlaceholder>
          )}
        </DropZone>
        {action.busy && <Note>正在抽帧并计算动作量曲线，约十几秒…</Note>}
        <ErrorNote>{action.error}</ErrorNote>
        {video && !meta && !action.busy && <Button onClick={() => action.run(() => extractVideo('orbit'))}>重新抽帧</Button>}
        {meta && (
          <>
            <Note tone="ok">
              {meta.count} 帧，{meta.fps} fps，{meta.times.at(-1)?.toFixed(2)} 秒，原片 {meta.source_size.join('×')}，画布 {meta.canvas.join('×')}。
              {meta.bars.box.join(',') !== `0,0,${meta.source_size.join(',')}` && `\n检测到黑边或白边，已按 ${meta.bars.mode} 去掉。`}
              {meta.suggestion?.notes.length ? '\n' + meta.suggestion.notes.join('\n') : ''}
            </Note>
            <div className="space-y-2 rounded-lg bg-soft/70 p-3 text-sm text-ink-2">
              <p className="font-medium text-ink">核对成片</p>
              <ul className="list-disc space-y-1 pl-5 leading-relaxed marker:text-accent">
                <li>从平视开始，先抬头到正上方，顺时针连续经过八个方向，转回正上方后自然回到平视。</li>
                <li>头发、头饰和肩部始终在画幅内。</li>
                <li>回到平视后先停稳，再眨眼一次、呼吸一次，期间头的朝向不变。缺一个也能继续。</li>
              </ul>
            </div>
            <Button variant="primary" className="w-full" iconRight={<ArrowRight size={15} />} onClick={() => go('pick')}>下一步：选帧找圆</Button>
          </>
        )}
      </Section>
    </div>
  )
}
