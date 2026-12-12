import { type ButtonHTMLAttributes, type CSSProperties, type DragEvent, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, useEffect, useRef, useState } from 'react'
import { copyText, errorText } from '../util'
import { AlertTriangle, Check, ChevronRight, CircleCheck, CircleX, Copy, ImageIcon, Info } from './icons'

// ---------- 按钮 ----------

const VARIANTS = {
  primary: 'bg-accent text-white shadow-sm shadow-accent/25 hover:bg-accent-hover disabled:bg-accent/40 disabled:shadow-none',
  default: 'border border-line-strong bg-surface text-ink hover:border-faint hover:bg-soft disabled:border-line disabled:bg-surface disabled:text-faint',
  ghost: 'text-ink-2 hover:bg-soft hover:text-ink disabled:bg-transparent disabled:text-faint',
  danger: 'border border-danger-line bg-surface text-danger hover:bg-danger-soft',
  dangerSolid: 'bg-danger text-white shadow-sm hover:bg-danger/90',
}
const SIZES = {
  sm: 'min-h-7 gap-1 rounded-md px-2.5 py-1 text-xs',
  md: 'min-h-9 gap-1.5 rounded-lg px-3.5 py-1.5 text-sm',
}
type Variant = keyof typeof VARIANTS
type Size = keyof typeof SIZES

export const buttonClass = (variant: Variant = 'default', size: Size = 'md') =>
  `inline-flex shrink-0 select-none items-center justify-center font-medium transition-[color,background-color,border-color,box-shadow] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed ${SIZES[size]} ${VARIANTS[variant]}`

export function Button({ variant = 'default', size = 'md', icon, iconRight, className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant; size?: Size; icon?: ReactNode; iconRight?: ReactNode
}) {
  return (
    <button type="button" {...props} className={`${buttonClass(variant, size)} ${className}`}>
      {icon}{children}{iconRight}
    </button>
  )
}

/** 只有图标的按钮，title 同时作为提示和无障碍名称。 */
export function IconButton({ title, className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { title: string }) {
  return (
    <button type="button" title={title} aria-label={title} {...props}
      className={`grid size-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 ${className}`}>
      {children}
    </button>
  )
}

// ---------- 卡片和提示 ----------

export function Section({ title, children, actions, className = '', collapsible = false, defaultOpen = true }: {
  title: ReactNode; children: ReactNode; actions?: ReactNode; className?: string; collapsible?: boolean; defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const shown = !collapsible || open
  return (
    <section className={`rounded-card border border-line bg-surface shadow-card ${className}`}>
      <div className="flex min-h-12 items-center justify-between gap-2 px-4 py-2">
        {collapsible ? (
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
            className="-ml-1 flex items-center gap-1.5 rounded-md px-1 py-0.5 text-sm font-semibold text-ink hover:text-accent">
            <ChevronRight size={15} className={`text-muted transition-transform ${open ? 'rotate-90' : ''}`} />{title}
          </button>
        ) : <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">{title}</h3>}
        {actions && shown && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {shown && <div className="space-y-3 border-t border-line/70 px-4 pb-4 pt-3.5">{children}</div>}
    </section>
  )
}

/** 小号折叠区，替代 <details>。 */
export function Disclosure({ summary, children, className = '' }: { summary: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={className}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex items-center gap-1 text-sm text-ink-2 hover:text-accent disabled:cursor-not-allowed disabled:text-faint">
        <ChevronRight size={14} className={`transition-transform ${open ? 'rotate-90' : ''}`} />{summary}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  )
}

const TONES = {
  info: { box: 'border-accent-line/70 bg-accent-soft/60 text-ink-2', icon: <Info className="mt-0.5 text-accent" /> },
  warn: { box: 'border-warn-line bg-warn-soft text-warn', icon: <AlertTriangle className="mt-0.5" /> },
  ok: { box: 'border-ok-line bg-ok-soft text-ok', icon: <CircleCheck className="mt-0.5" /> },
}

export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: keyof typeof TONES }) {
  return (
    <div data-tone={tone} className={`flex gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] leading-relaxed ${TONES[tone].box}`}>
      {TONES[tone].icon}
      <div className="min-w-0 flex-1 whitespace-pre-line">{children}</div>
    </div>
  )
}

export function ErrorNote({ children }: { children?: ReactNode }) {
  if (!children) return null
  return (
    <div data-tone="error" className="flex gap-2.5 rounded-lg border border-danger-line bg-danger-soft px-3 py-2.5 text-[13px] leading-relaxed text-danger">
      <CircleX className="mt-0.5" />
      <div className="min-w-0 flex-1 whitespace-pre-wrap break-all">{children}</div>
    </div>
  )
}

/** 运行一个异步操作，统一处理进行中状态和报错。 */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true)
    setError(null)
    try {
      return await action()
    } catch (problem) {
      setError(errorText(problem))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run, clear: () => setError(null) }
}

export function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button variant="ghost" size="sm" className={done ? 'text-ok hover:text-ok' : ''} icon={done ? <Check size={14} /> : <Copy size={14} />}
      onClick={async () => { if (await copyText(text)) { setDone(true); setTimeout(() => setDone(false), 1500) } }}>
      {done ? '已复制' : label}
    </Button>
  )
}

export function PromptCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-soft/50">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-surface/70 py-1 pl-3 pr-1">
        <span className="text-xs font-medium text-muted">{title}</span>
        <CopyButton text={text} label="复制提示词" />
      </div>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap px-3 py-2.5 font-sans text-[13px] leading-relaxed text-ink-2">{text}</pre>
    </div>
  )
}

// ---------- 表单控件 ----------

export const inputClass = 'h-8 w-full rounded-lg border border-line-strong bg-surface px-2.5 text-sm text-ink transition-[border-color,box-shadow] placeholder:text-faint hover:border-faint focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-soft disabled:text-faint'

export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="flex items-center gap-1 text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="block text-xs leading-relaxed text-faint">{hint}</span>}
    </label>
  )
}

export function Select({ className = '', ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputClass} ui-select ${className}`} />
}

export function Checkbox({ children, className = '', ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { children: ReactNode }) {
  return (
    <label className={`inline-flex cursor-pointer select-none items-center gap-2 text-sm text-ink-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:text-faint ${className}`}>
      <input type="checkbox" className="ui-check" {...props} />{children}
    </label>
  )
}

export function Radio({ children, className = '', ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { children: ReactNode }) {
  return (
    <label className={`inline-flex cursor-pointer select-none items-center gap-2 text-sm text-ink-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:text-faint ${className}`}>
      <input type="radio" className="ui-check" {...props} />{children}
    </label>
  )
}

export function Slider({ value, min, max, step, onChange, className = '', disabled }: {
  value: number; min: number; max: number; step: number; onChange: (value: number) => void; className?: string; disabled?: boolean
}) {
  const percent = max > min ? ((value - min) / (max - min)) * 100 : 0
  return (
    <input type="range" min={min} max={max} step={step} value={value} disabled={disabled}
      className={`ui-range ${className}`} style={{ '--p': `${percent}%` } as CSSProperties}
      onChange={event => onChange(Number(event.target.value))} />
  )
}

/** 分段切换。每段都是普通按钮，名字就是文字。 */
export function Segmented<T extends string>({ value, options, onChange, className = '', size = 'md' }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (value: T) => void; className?: string; size?: Size
}) {
  return (
    <div className={`inline-flex rounded-lg bg-soft-2/80 p-0.5 ${className}`}>
      {options.map(option => (
        <button key={option.value} type="button" onClick={() => onChange(option.value)} aria-pressed={value === option.value}
          className={`flex-1 whitespace-nowrap rounded-md font-medium transition-all ${size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm'} ${
            value === option.value ? 'bg-surface text-accent shadow-sm shadow-ink/10' : 'text-muted hover:text-ink'}`}>
          {option.label}
        </button>
      ))}
    </div>
  )
}

// ---------- 上传：点击选择或拖入 ----------

/** 各处接收的文件类型。带上扩展名，系统没给出文件类型时也能认出来。 */
export const ACCEPT = {
  image: 'image/*,.png,.jpg,.jpeg,.webp',
  png: 'image/png,.png',
  video: 'video/*,.mp4,.mov,.m4v,.webm,.mkv',
  zip: '.zip',
}

function accepts(file: File, accept: string) {
  const name = file.name.toLowerCase()
  const type = file.type.toLowerCase()
  return accept.split(',').map(rule => rule.trim().toLowerCase()).some(rule =>
    rule.startsWith('.') ? name.endsWith(rule) : rule.endsWith('/*') ? type.startsWith(rule.slice(0, -1)) : type === rule)
}

/** 不能上传时的原因；true 表示没有具体原因。 */
type Blocked = string | boolean | undefined

// 区域可以嵌套（按钮在拖放区里），同一次拖放只由最里层处理
const handledDrops = new WeakSet<Event>()

/** 拖放接收。收不了、收不到都弹出原因，不会悄悄没反应。 */
function useFileDrop(accept: string, onFile: (file: File) => void, blocked: Blocked) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)  // 进出子元素时 dragenter/dragleave 成对触发，按层数判断是否真的离开
  const take = (files: FileList | null | undefined) => {
    const file = files?.[0]
    if (!file) return toast('没有拿到文件。从聊天软件或网页里拖出来的，请先保存到电脑上，再从文件夹拖进来。')
    if (blocked) return toast(typeof blocked === 'string' ? blocked : '现在不能上传')
    if (!accepts(file, accept)) return toast(`「${file.name}」不是这里需要的文件类型`)
    onFile(file)
  }
  const handlers = {
    onDragEnter: (event: DragEvent) => { event.preventDefault(); depth.current += 1; setOver(true) },
    onDragOver: (event: DragEvent) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' },
    onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false) },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      depth.current = 0
      setOver(false)
      if (handledDrops.has(event.nativeEvent)) return
      handledDrops.add(event.nativeEvent)
      take(event.dataTransfer.files)
    },
  }
  return { over, take, handlers }
}

function HiddenInput({ accept, disabled, take }: { accept: string; disabled?: boolean; take: (files: FileList | null) => void }) {
  return <input type="file" accept={accept} className="hidden" disabled={disabled}
    onChange={event => { const files = event.target.files; take(files); event.target.value = '' }} />
}

/** 选文件按钮，也能把文件拖到按钮上。disabled 可以写成原因，拖进来时提示。 */
export function FileButton({ accept, onFile, children, disabled, variant = 'default', size = 'md', icon }: {
  accept: string; onFile: (file: File) => void; children: ReactNode; disabled?: Blocked; variant?: Variant; size?: Size; icon?: ReactNode
}) {
  const { over, take, handlers } = useFileDrop(accept, onFile, disabled)
  return (
    <label {...handlers} title={typeof disabled === 'string' ? disabled : undefined}
      className={`drop-zone ${buttonClass(variant, size)} ${over ? 'ring-3 ring-accent/30' : ''} ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
      {icon}{children}
      <HiddenInput accept={accept} disabled={!!disabled} take={take} />
    </label>
  )
}

/** 整块区域接收拖进来的文件。clickable 时点击区域也能选文件（区域里有视频控件时不要开）。 */
export function DropZone({ accept, onFile, blocked, clickable, what, className = '', children }: {
  accept: string; onFile: (file: File) => void; blocked?: Blocked; clickable?: boolean; what: string; className?: string; children: ReactNode
}) {
  const { over, take, handlers } = useFileDrop(accept, onFile, blocked)
  const overlay = over && (
    <div className={`pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-xl border-2 border-dashed p-4 text-center text-sm font-medium backdrop-blur-[1px] ${
      blocked ? 'border-warn/60 bg-warn-soft/95 text-warn' : 'border-accent bg-accent-soft/95 text-accent'}`}>
      {blocked ? (typeof blocked === 'string' ? blocked : '现在不能上传') : `松开即可上传${what}`}
    </div>
  )
  if (clickable && !blocked) {
    return (
      <label {...handlers} className={`drop-zone group relative block cursor-pointer rounded-xl ${className}`}>
        {children}
        <HiddenInput accept={accept} take={take} />
        {overlay}
      </label>
    )
  }
  return <div {...handlers} className={`drop-zone group relative rounded-xl ${className}`}>{children}{overlay}</div>
}

/** 拖放区里还没有文件时的大号占位。 */
export function UploadPlaceholder({ icon, children, active = true }: { icon: ReactNode; children: ReactNode; active?: boolean }) {
  return (
    <div className={`grid aspect-[4/3] place-items-center rounded-xl border-2 border-dashed border-line-strong bg-soft/50 p-6 text-center transition-colors ${
      active ? 'group-hover:border-accent/50 group-hover:bg-accent-soft/50' : ''}`}>
      <div className="space-y-3">
        <div className={`mx-auto grid size-12 place-items-center rounded-full bg-surface shadow-card ${active ? 'text-accent' : 'text-faint'}`}>{icon}</div>
        <p className={`text-sm ${active ? 'text-ink-2' : 'text-faint'}`}>{children}</p>
      </div>
    </div>
  )
}

/** 图片还没有时的占位，比例 4:3。 */
export function EmptyImage({ label, className = '' }: { label: string; className?: string }) {
  return (
    <div className={`grid aspect-[4/3] place-items-center rounded-xl border border-dashed border-line-strong bg-soft/60 p-3 text-center ${className}`}>
      <div className="space-y-1.5 text-faint">
        <ImageIcon size={22} className="mx-auto" />
        {label && <p className="text-xs leading-relaxed">{label}</p>}
      </div>
    </div>
  )
}

// ---------- 全局提示、确认框与拖放兜底 ----------

type ToastTone = 'info' | 'ok' | 'warn'
const TOAST_ICONS: Record<ToastTone, ReactNode> = {
  info: <Info className="mt-0.5 text-accent-line" />,
  ok: <CircleCheck className="mt-0.5 text-emerald-300" />,
  warn: <AlertTriangle className="mt-0.5 text-amber-300" />,
}

let showToast: ((text: string, tone: ToastTone) => void) | null = null
export function toast(text: string, tone: ToastTone = 'warn') {
  if (showToast) showToast(text, tone)
  else alert(text)
}

/** 挂在页面根部：文件拖到上传区域以外时不让浏览器把文件直接打开，并标出所有能放的区域。 */
export function DropGuard() {
  const [message, setMessage] = useState<{ text: string; tone: ToastTone } | null>(null)
  useEffect(() => {
    let hide: ReturnType<typeof setTimeout> | undefined
    let idle: ReturnType<typeof setTimeout> | undefined
    showToast = (text, tone) => { setMessage({ text, tone }); clearTimeout(hide); hide = setTimeout(() => setMessage(null), 5000) }
    const root = document.documentElement
    const isField = (target: EventTarget | null) => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    const onDragOver = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return
      root.dataset.dragging = ''
      clearTimeout(idle)
      idle = setTimeout(() => delete root.dataset.dragging, 250)
      // 上传区域已经接手（preventDefault 过）的不管；其余位置禁止放下，光标显示禁止
      if (event.defaultPrevented || isField(event.target)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'none'
    }
    const onDrop = (event: globalThis.DragEvent) => {
      delete root.dataset.dragging
      if (!event.defaultPrevented && !isField(event.target)) event.preventDefault()
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    return () => {
      showToast = null
      clearTimeout(hide)
      clearTimeout(idle)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [])
  if (!message) return null
  return (
    <div role="alert" key={message.text}
      className="ui-rise fixed bottom-6 left-1/2 z-50 flex max-w-lg -translate-x-1/2 items-start gap-2.5 rounded-xl bg-ink/95 px-4 py-3 text-sm leading-relaxed text-white shadow-pop">
      {TOAST_ICONS[message.tone]}
      <span>{message.text}</span>
    </div>
  )
}

type Ask = { title: string; body?: string; confirm?: string; cancel?: string; danger?: boolean; resolve: (ok: boolean) => void }
let pushAsk: ((ask: Ask) => void) | null = null

/** 页面内的确认框，替代浏览器自带的 confirm()。 */
export function confirmDialog(options: Omit<Ask, 'resolve'>): Promise<boolean> {
  if (!pushAsk) return Promise.resolve(confirm([options.title, options.body].filter(Boolean).join('\n')))
  return new Promise(resolve => pushAsk!({ ...options, resolve }))
}

/** 挂在页面根部，显示 confirmDialog 的确认框。 */
export function DialogHost() {
  const [ask, setAsk] = useState<Ask | null>(null)
  useEffect(() => {
    pushAsk = next => setAsk(previous => { previous?.resolve(false); return next })
    return () => { pushAsk = null }
  }, [])
  const finish = (ok: boolean) => { ask?.resolve(ok); setAsk(null) }
  useEffect(() => {
    if (!ask) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); finish(false) } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }) // 每次渲染重新绑定，拿到最新的 ask
  if (!ask) return null
  return (
    <div className="ui-fade fixed inset-0 z-[60] grid place-items-center bg-ink/30 p-4 backdrop-blur-[2px]"
      onMouseDown={event => { if (event.target === event.currentTarget) finish(false) }}>
      <div role="dialog" aria-modal="true" aria-labelledby="dialog-title" className="ui-pop w-full max-w-sm rounded-2xl bg-surface p-5 shadow-pop">
        <div className="flex gap-3.5">
          <div className={`grid size-10 shrink-0 place-items-center rounded-full ${ask.danger ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-accent'}`}>
            {ask.danger ? <AlertTriangle size={18} /> : <Info size={18} />}
          </div>
          <div className="min-w-0 pt-1">
            <h2 id="dialog-title" className="text-[15px] font-semibold text-ink">{ask.title}</h2>
            {ask.body && <p className="mt-1.5 text-sm leading-relaxed text-muted">{ask.body}</p>}
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={() => finish(false)}>{ask.cancel ?? '取消'}</Button>
          <Button autoFocus variant={ask.danger ? 'dangerSolid' : 'primary'} onClick={() => finish(true)}>{ask.confirm ?? '确定'}</Button>
        </div>
      </div>
    </div>
  )
}

/** 点击外部或按 Esc 时关闭浮层。 */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) close() }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey) }
  }, [open, close])
  return ref
}

/** Blob → 对象地址，卸载时回收。 */
export function useObjectURL(blob: Blob | null | undefined) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) { setUrl(null); return }
    const created = URL.createObjectURL(blob)
    setUrl(created)
    return () => URL.revokeObjectURL(created)
  }, [blob])
  return url
}
