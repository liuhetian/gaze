import { useEffect, useMemo, useRef, useState } from 'react'
import { type FrameSet, useFrames } from '../components/frames'
import { FrameView, sweepHeat } from '../components/FrameView'
import { type Band, type Pin, Timeline } from '../components/Timeline'
import { ArrowRight, DirIcon, Keyboard } from '../components/icons'
import { Button, Checkbox, ErrorNote, Field, Note, Section, Segmented, Select, Slider, useAction } from '../components/ui'
import { type Direction, DIRECTIONS, SOURCE_ORDER } from '../core/motion'
import { autofill, buildPlan, emptySelection, orderProblems, type Selection, validateSelection } from '../core/plan'
import type { StepProps } from '../pages/ProjectPage'
import { commitPlan, planFromSelection } from '../store/pipeline'
import { useProject } from '../store/project'
import type { FramesMeta } from '../store/types'

type Slot = Direction | 'center' | 'second-up'

export const NAMES: Record<Slot, string> = {
  right: '右', 'down-right': '右下', down: '下', 'down-left': '左下', left: '左', 'up-left': '左上', up: '上', 'up-right': '右上',
  center: '正视', 'second-up': '第二次抬头',
}
export const ARROWS: Record<Slot, string> = {
  right: '→', 'down-right': '↘', down: '↓', 'down-left': '↙', left: '←', 'up-left': '↖', up: '↑', 'up-right': '↗', center: '●', 'second-up': '↑²',
}
/** 九宫格按屏幕方位排列，按键与格子位置对应 */
const GRID: { slot: Slot; keys: string[] }[] = [
  { slot: 'up-left', keys: ['q', '7'] }, { slot: 'up', keys: ['w', '8'] }, { slot: 'up-right', keys: ['e', '9'] },
  { slot: 'left', keys: ['a', '4'] }, { slot: 'center', keys: ['s', '5'] }, { slot: 'right', keys: ['d', '6'] },
  { slot: 'down-left', keys: ['z', '1'] }, { slot: 'down', keys: ['x', '2'] }, { slot: 'down-right', keys: ['c', '3'] },
]
const SECOND_UP_KEYS = ['f', '0']
/** 指定完一格后自动前进的顺序：原片顺序，最后是正视 */
const ADVANCE: Slot[] = [...SOURCE_ORDER, 'second-up', 'center']

function initialSelection(meta: FramesMeta, saved: Selection | undefined): Selection {
  if (saved) return saved
  const selection = emptySelection(meta.canvas)
  const suggestion = meta.suggestion
  if (suggestion) {
    selection.center = suggestion.center
    selection.main = { ...suggestion.main }
    selection.secondUp = suggestion.second_up
  }
  return autofill(selection, meta.motion ?? [])
}

const slotFrame = (selection: Selection, slot: Slot) =>
  slot === 'center' ? selection.center : slot === 'second-up' ? selection.secondUp : selection.main[slot] ?? null

export function PickerStep({ go }: StepProps) {
  const project = useProject(state => state.project)!
  const meta = project.orbitMeta
  const { frames, progress } = useFrames('orbit')
  if (!meta) return (
    <div className="space-y-4 p-16 text-center text-sm text-muted">
      <p>还没有环转视频。视频在上一步「环转视频」里上传。</p>
      <Button variant="primary" iconRight={<ArrowRight size={15} />} onClick={() => go('orbit')}>去上传环转视频</Button>
    </div>
  )
  if (!frames) return <div className="p-16 text-center text-sm text-muted">正在把 {meta.count} 帧载入内存… {progress[0]}/{progress[1] || meta.count}</div>
  return <Picker meta={meta} frames={frames} go={go} />
}

function Picker({ meta, frames, go }: { meta: FramesMeta; frames: FrameSet; go: (step: string) => void }) {
  const project = useProject(state => state.project)!
  const update = useProject(state => state.update)
  const curve = meta.motion ?? []
  const [selection, setSelection] = useState(() => initialSelection(meta, project.selection))
  const [current, setCurrent] = useState(() => selection.main.up ?? 0)
  const [active, setActive] = useState<Slot>('up')
  const [mode, setMode] = useState<'frames' | 'circle'>('frames')
  const [compare, setCompare] = useState<'auto' | 'none' | 'up' | 'center'>('auto')
  const [showHeat, setShowHeat] = useState(true)
  const [zoom, setZoom] = useState(1)
  const action = useAction()
  const [notes, setNotes] = useState<string[]>([])

  // 选帧存回项目（防抖）
  useEffect(() => {
    const timer = setTimeout(() => update(draft => { draft.selection = selection }), 400)
    return () => clearTimeout(timer)
  }, [selection, update])

  const problems = useMemo(() => validateSelection(selection), [selection])
  const badOrder = useMemo(() => orderProblems(selection), [selection])
  const clamp = (frame: number) => Math.max(0, Math.min(meta.count - 1, frame))

  const assign = (slot: Slot, frame: number, advance = false) => {
    setSelection(previous => {
      const next = structuredClone(previous)
      if (slot === 'center') next.center = frame
      else if (slot === 'second-up') { next.secondUp = frame; next.locked = next.locked.filter(d => d !== 'up-left') }
      else {
        next.main[slot] = frame
        // 主方向一动，它前后两段的中间帧都重新均分
        const before = SOURCE_ORDER[(SOURCE_ORDER.indexOf(slot) + 7) % 8]
        next.locked = next.locked.filter(d => d !== slot && d !== before)
      }
      return autofill(next, curve)
    })
    if (advance) {
      const following = ADVANCE[(ADVANCE.indexOf(slot) + 1) % ADVANCE.length]
      setActive(following)
      const target = slotFrame(selection, following)
      if (target != null) setCurrent(target)
    }
  }

  const moveBetween = (direction: Direction, index: number, frame: number) => setSelection(previous => {
    const next = structuredClone(previous)
    const list = [...(next.between[direction] ?? [])]
    list[index] = frame
    next.between[direction] = list
    if (!next.locked.includes(direction)) next.locked.push(direction)
    return autofill(next, curve) // 锁定的方向不动，只重算闭合
  })

  // 键盘
  const latest = useRef({ current, active, assign, mode })
  latest.current = { current, active, assign, mode }
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement || event.metaKey || event.ctrlKey || event.altKey) return
      if (document.querySelector('[aria-modal="true"]')) return  // 确认框打开时不处理
      const { current: now, active: slot, assign: put, mode: currentMode } = latest.current
      const key = event.key.toLowerCase()
      const step = event.shiftKey ? 5 : 1
      if (key === 'arrowleft') setCurrent(clamp(now - step))
      else if (key === 'arrowright') setCurrent(clamp(now + step))
      else if (key === 'home') setCurrent(0)
      else if (key === 'end') setCurrent(meta.count - 1)
      else if (currentMode !== 'frames') return
      else if (key === 'enter' || key === ' ') put(slot, now, true)
      else if (SECOND_UP_KEYS.includes(key)) { setActive('second-up'); put('second-up', now) }
      else {
        const cell = GRID.find(item => item.keys.includes(key))
        if (!cell) return
        setActive(cell.slot)
        put(cell.slot, now)
      }
      event.preventDefault()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [meta.count]) // eslint-disable-line react-hooks/exhaustive-deps

  const pins: Pin[] = useMemo(() => {
    const result: Pin[] = []
    for (const direction of DIRECTIONS) {
      const frame = selection.main[direction]
      if (frame != null) result.push({ id: `main:${direction}`, frame, label: `${ARROWS[direction]} ${NAMES[direction]}`, color: active === direction ? '#6a4fc3' : '#8b74d9', major: true, draggable: true, warn: badOrder.has(direction) })
      ;(selection.between[direction] ?? []).forEach((value, i) => result.push({
        id: `between:${direction}:${i}`, frame: value, label: '', major: false, draggable: true,
        color: selection.locked.includes(direction) ? '#f472b6' : 'rgba(255,255,255,.75)',
      }))
    }
    selection.closure.filter(frame => frame !== selection.secondUp).forEach((frame, i) =>
      result.push({ id: `closure:${i}`, frame, label: '', color: '#fb923c', major: false, draggable: false }))
    if (selection.secondUp != null) result.push({ id: 'second-up', frame: selection.secondUp, label: '↑² 第二次抬头', color: '#db2777', major: true, draggable: true, warn: badOrder.has('second-up') })
    if (selection.center != null) result.push({ id: 'center', frame: selection.center, label: '● 正视', color: '#059669', major: true, draggable: true })
    return result
  }, [selection, active, badOrder])

  const bands: Band[] = useMemo(() => {
    const result: Band[] = [{ from: 0, to: 0, color: 'rgba(161,161,170,.35)', label: '' }]
    const tail = Math.min(5, meta.count - 1)
    result.push({ from: meta.count - tail, to: meta.count - 1, color: 'rgba(161,161,170,.35)', label: '' })
    const s = meta.suggestion
    if (s?.rest != null) {
      const end = s.blink != null ? s.blink - 1 : Math.min(meta.count - 1, s.rest + 15)
      result.push({ from: s.rest, to: end, color: 'rgba(16,185,129,.22)', label: '停稳段' })
      if (s.blink != null) result.push({ from: s.blink, to: Math.min(meta.count - 1, s.blink + 5), color: 'rgba(244,114,182,.2)', label: '眨眼' })
    }
    return result
  }, [meta])

  const onPinMove = (id: string, frame: number) => {
    const [kind, name, index] = id.split(':')
    if (kind === 'main') assign(name as Direction, frame)
    else if (kind === 'center') assign('center', frame)
    else if (kind === 'second-up') assign('second-up', frame)
    else if (kind === 'between') moveBetween(name as Direction, Number(index), frame)
  }

  const compareFrame = (() => {
    if (mode === 'circle') return null
    const choice = compare === 'auto' ? (active === 'second-up' ? 'up' : 'none') : compare
    if (choice === 'up') return selection.main.up ?? null
    if (choice === 'center') return selection.center
    return null
  })()

  const heat = useMemo(() => {
    if (mode !== 'circle' || !showHeat || selection.center == null) return null
    const others = DIRECTIONS.map(direction => selection.main[direction]).filter((f): f is number => f != null)
    return sweepHeat(frames.previews, selection.center, others)
  }, [mode, showHeat, selection.center, selection.main, frames])

  const pack = () => action.run(async () => {
    const { plan, kept } = planFromSelection(buildPlan(selection))
    await update(draft => { draft.selection = selection })
    const result = await commitPlan(plan, '按选帧打包' + (kept ? '（沿用已有的加密和禁停）' : ''))
    setNotes(result.builds.idleError ? [`待机没接上：${result.builds.idleError}`] : [])
    go('preview')
  })

  const shownFrame = mode === 'circle' && selection.center != null ? selection.center : current

  return (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center rounded-card border border-line bg-soft p-3">
          <FrameView frames={frames} index={shownFrame} canvasSize={meta.canvas}
            compare={compareFrame} heat={heat}
            circle={mode === 'frames' ? null : undefined}
            editCircle={mode === 'circle' ? {
              eye: selection.eye, radius: selection.radius,
              onChange: (eye, radius) => setSelection(previous => ({ ...previous, eye, radius })),
            } : null} />
          <div className="mt-2 rounded-full bg-surface/80 px-3 py-0.5 text-xs tabular-nums text-muted">
            {mode === 'circle'
              ? '在正视帧上先点左眼、再点右眼定圆心；拖圆右侧的白点定半径。红色是八个方向转头扫过的范围。'
              : `帧 ${shownFrame} · ${meta.times[shownFrame]?.toFixed(2)}s${compareFrame != null ? ` · 叠加帧 ${compareFrame}` : ''}`}
          </div>
        </div>

        <aside className="flex w-[340px] shrink-0 flex-col gap-3 overflow-y-auto pb-0.5 [&>*]:shrink-0">
          <Segmented className="w-full" value={mode} onChange={setMode}
            options={[{ value: 'frames', label: '选帧' }, { value: 'circle', label: '找圆' }]} />

          {mode === 'frames' ? (
            <>
              <div className="grid grid-cols-3 gap-1.5">
                {GRID.map(({ slot, keys }) => (
                  <SlotCell key={slot} slot={slot} hotkey={keys[0]} frame={slotFrame(selection, slot)} frames={frames}
                    active={active === slot} warn={badOrder.has(slot)}
                    onClick={() => { setActive(slot); const f = slotFrame(selection, slot); if (f != null) setCurrent(f) }} />
                ))}
              </div>
              <SlotCell slot="second-up" hotkey="f" frame={selection.secondUp} frames={frames} wide
                active={active === 'second-up'} warn={badOrder.has('second-up')}
                onClick={() => { setActive('second-up'); if (selection.secondUp != null) setCurrent(selection.secondUp) }} />
              <Button variant="primary" onClick={() => assign(active, current, true)}>
                把帧 {current} 设为「{NAMES[active]}」 <kbd className="ml-1 rounded bg-white/20 px-1.5 font-mono text-[11px]">Enter</kbd>
              </Button>
              <Section title={<><Keyboard size={15} className="text-muted" />操作说明</>} collapsible defaultOpen={false}>
              <div className="keys space-y-1.5 text-xs leading-relaxed text-muted">
                <p><b className="text-ink-2">定位</b>：拖时间轴或滚轮，<kbd>←</kbd><kbd>→</kbd> 逐帧，加 Shift 跳 5 帧。</p>
                <p><b className="text-ink-2">指定</b>：<kbd>Q W E / A S D / Z X C</kbd>（或小键盘）把当前帧设给对应格，<kbd>F</kbd> 设第二次抬头；<kbd>Enter</kbd> 设给选中格并跳到下一格。</p>
                <p><b className="text-ink-2">微调</b>：直接拖时间轴上的图钉。白色细线是自动均分的中间帧，拖动后变粉色并锁定。</p>
                <p><b className="text-ink-2">正视</b>：在绿色停稳段里、眨眼之前，取双眼完全睁开的一帧。首帧和片尾几帧（灰色）不要用。</p>
              </div>
              </Section>
              <Field label="叠加对比">
                <Select value={compare} onChange={event => setCompare(event.target.value as typeof compare)}>
                  <option value="auto">自动（选第二次抬头时叠第一次）</option>
                  <option value="none">不叠加</option>
                  <option value="up">第一次抬头</option>
                  <option value="center">正视</option>
                </Select>
              </Field>
              {selection.locked.length > 0 && (
                <Button variant="ghost" size="sm" onClick={() => setSelection(previous => autofill({ ...previous, locked: [] }, curve))}>
                  中间帧全部恢复自动均分
                </Button>
              )}
            </>
          ) : (
            <div className="space-y-4 rounded-card border border-line bg-surface p-4 text-sm shadow-card">
              <p className="leading-relaxed text-ink-2">指针在圆内时角色保持正视，移出圆才向外看。圆要盖住转头时头部扫过的范围。</p>
              <p className="text-xs tabular-nums text-muted">圆心 ({selection.eye[0].toFixed(3)}, {selection.eye[1].toFixed(3)})</p>
              <Field label={`半径 ${selection.radius.toFixed(3)}（占画高）`}>
                <Slider min={0.05} max={0.5} step={0.005} value={selection.radius}
                  onChange={value => setSelection(previous => ({ ...previous, radius: value }))} />
              </Field>
              <Checkbox checked={showHeat} onChange={event => setShowHeat(event.target.checked)}>显示扫动范围</Checkbox>
            </div>
          )}

          <div className="mt-auto space-y-2">
            {problems.length > 0 ? <Note tone="warn">{problems.join('\n')}</Note>
              : <Note tone="ok">选帧完整：8 个主方向、24 张中间帧、正视和闭合路线。</Note>}
            {notes.length > 0 && <Note tone="warn">{notes.join('\n')}</Note>}
            <ErrorNote>{action.error}</ErrorNote>
            <Button variant="primary" className="w-full" disabled={problems.length > 0 || action.busy} onClick={pack}>
              {action.busy ? '正在打包并接入待机，约半分钟…' : <>打包并预览<ArrowRight size={15} /></>}
            </Button>
          </div>
        </aside>
      </div>

      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <Timeline count={meta.count} times={meta.times} motion={meta.motion} previews={frames.previews}
            current={current} onScrub={setCurrent} pins={pins} bands={bands} onPinMove={onPinMove} zoom={zoom} />
        </div>
        <label className="flex w-28 shrink-0 flex-col gap-1.5 text-xs text-muted">
          <span className="tabular-nums">缩放 {zoom.toFixed(1)}×</span>
          <Slider min={1} max={6} step={0.5} value={zoom} onChange={setZoom} />
        </label>
      </div>
    </div>
  )
}

function SlotCell({ slot, hotkey, frame, frames, active, warn, onClick, wide = false }: {
  slot: Slot; hotkey: string; frame: number | null; frames: FrameSet; active: boolean; warn: boolean; onClick: () => void; wide?: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const g = element.getContext('2d')!
    g.clearRect(0, 0, element.width, element.height)
    if (frame != null && frames.previews[frame]) g.drawImage(frames.previews[frame], 0, 0, element.width, element.height)
  }, [frame, frames])
  const ring = warn ? 'ring-2 ring-danger' : active ? 'ring-2 ring-accent ring-offset-2 ring-offset-page' : 'ring-1 ring-line hover:ring-accent-line'
  return (
    <button type="button" onClick={onClick}
      className={`relative overflow-hidden rounded-lg text-left transition-shadow ${ring} ${wide ? 'flex items-center gap-2.5 bg-surface p-1.5 pr-3' : 'bg-soft'}`}>
      <canvas ref={canvas} width={160} height={120} className={wide ? 'aspect-[4/3] w-20 shrink-0 rounded-md' : 'block w-full'} />
      <span className={`${wide ? 'flex-1 text-ink-2' : 'absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-black/0 px-1.5 pb-1 pt-3 text-white'} flex items-center justify-between text-[11px]`}>
        <span className="flex items-center gap-1 font-medium"><DirIcon slot={slot} size={12} />{NAMES[slot]}</span>
        <span className="tabular-nums opacity-85">{frame ?? '—'} <kbd className="ml-0.5 font-mono uppercase opacity-70">{hotkey}</kbd></span>
      </span>
    </button>
  )
}
