import { useStoredFile } from '../components/hooks'
import { ArrowRight, Film, Upload } from '../components/icons'
import { ACCEPT, Button, DropZone, ErrorNote, FileButton, Note, PromptCard, Section, UploadPlaceholder, useAction, useObjectURL } from '../components/ui'
import { PROMPTS } from '../core/prompts'
import type { StepProps } from '../pages/ProjectPage'
import { boardsFresh, extractVideo, makeBoards, saveFile } from '../store/pipeline'
import { useProject } from '../store/project'
import { ImageBox } from './FrontStep'

export function ReturnStep({ go }: StepProps) {
  const project = useProject(state => state.project)!
  const first = useStoredFile('board-first.png')
  const last = useStoredFile('board-last.png')
  const video = useStoredFile('return.mp4')
  const videoURL = useObjectURL(video)
  const boards = useAction()
  const upload = useAction()
  const fresh = boardsFresh(project)
  const hasBoards = !!project.builds.boardsSignature
  const take = (file: File) => upload.run(async () => { await saveFile('return.mp4', file); await extractVideo('return') })
  const blocked = !fresh ? '先在左边生成九宫格，再上传回正视频' : upload.busy && '正在处理上一个视频，请稍等'

  if (!project.builds.orbit) return <div className="p-16 text-center text-sm text-muted">先完成环转预览。</div>

  return (
    <div className="mx-auto grid max-w-6xl items-start gap-5 p-6 lg:grid-cols-2">
      <Section title="回正九宫格" actions={
        <Button size="sm" variant={fresh ? 'default' : 'primary'} disabled={boards.busy} onClick={() => boards.run(makeBoards)}>
          {boards.busy ? '生成中…' : hasBoards ? '重新生成' : '生成九宫格'}
        </Button>
      }>
        {hasBoards && !fresh && <Note tone="warn">环转图集的主姿态变了，九宫格和据它生成的回正视频都对不上了，请重新生成九宫格并重做回正视频。</Note>}
        <p className="text-sm leading-relaxed text-ink-2">用环转网页实际使用的九张姿态拼成。首图每格朝向与格子位置一致，尾图九格都是同一张正视帧。点图片下载。</p>
        <div className="grid grid-cols-2 gap-3">
          <div><p className="mb-1.5 text-xs font-medium text-muted">图1 首帧</p><ImageBox blob={fresh ? first : null} label="还没生成" download="回正首图.png" /></div>
          <div><p className="mb-1.5 text-xs font-medium text-muted">图2 尾帧</p><ImageBox blob={fresh ? last : null} label="还没生成" download="回正尾图.png" /></div>
        </div>
        <ErrorNote>{boards.error}</ErrorNote>
        <Note>首帧用图1、尾帧用图2，时长设为 <b>4 秒</b>，默认用 maji 模型。</Note>
        <PromptCard title="回正视频提示词" text={PROMPTS.returnVideo} />
      </Section>

      <Section title="上传回正视频" actions={
        <FileButton accept={ACCEPT.video} size="sm" icon={<Upload size={14} />} variant={video ? 'default' : 'primary'} disabled={blocked} onFile={take}>
          {video ? '更换视频' : '上传视频'}
        </FileButton>
      }>
        <DropZone accept={ACCEPT.video} onFile={take} blocked={blocked} clickable={!videoURL} what="回正视频">
          {videoURL ? <video src={videoURL} controls loop className="w-full rounded-xl bg-black" /> : (
            <UploadPlaceholder icon={<Film size={22} />} active={fresh}>
              {fresh ? '把回正视频拖到这里，或点击选择' : '先在左边生成九宫格，再上传回正视频'}
            </UploadPlaceholder>
          )}
        </DropZone>
        {upload.busy && <Note>正在抽帧…</Note>}
        <ErrorNote>{upload.error}</ErrorNote>
        {project.returnMeta && (
          <>
            <Note tone="ok">{project.returnMeta.count} 帧，{project.returnMeta.times.at(-1)?.toFixed(2)} 秒。</Note>
            <p className="text-sm leading-relaxed text-ink-2">核对：八个外格都从起始姿态直接转到正面，中心格保持稳定。</p>
            <Button variant="primary" className="w-full" iconRight={<ArrowRight size={15} />} disabled={!fresh} onClick={() => go('final')}>下一步：最终图集</Button>
          </>
        )}
      </Section>
    </div>
  )
}
