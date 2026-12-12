import { type ButtonHTMLAttributes, type DragEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { copyText, errorText } from '../util'

const VARIANTS = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-500 disabled:bg-indigo-300',
  default: 'bg-white text-zinc-800 border border-zinc-300 hover:bg-zinc-50 disabled:text-zinc-400',
  ghost: 'text-zinc-600 hover:bg-zinc-100 disabled:text-zinc-300',
  danger: 'bg-white text-red-600 border border-red-200 hover:bg-red-50',
}

export function Button({ variant = 'default', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANTS }) {
  return (
    <button type="button" {...props}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`} />
  )
}

export function Section({ title, children, actions, className = '' }: { title: ReactNode; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`space-y-3 rounded-xl border border-zinc-200 bg-white p-4 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-800">{title}</h3>
        {actions && <div className="flex gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'ok' }) {
  const colors = { info: 'bg-sky-50 text-sky-900', warn: 'bg-amber-50 text-amber-900', ok: 'bg-emerald-50 text-emerald-900' }
  return <div className={`whitespace-pre-line rounded-md px-3 py-2 text-sm ${colors[tone]}`}>{children}</div>
}

export function ErrorNote({ children }: { children?: ReactNode }) {
  if (!children) return null
  return <div className="whitespace-pre-wrap break-all rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{children}</div>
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
    <Button onClick={async () => { if (await copyText(text)) { setDone(true); setTimeout(() => setDone(false), 1500) } }}>
      {done ? '已复制' : label}
    </Button>
  )
}

export function PromptCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-zinc-500">{title}</span>
        <CopyButton text={text} label="复制提示词" />
      </div>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-zinc-50 p-3 text-[13px] leading-relaxed text-zinc-700">{text}</pre>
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
export function FileButton({ accept, onFile, children, disabled, variant = 'default' }: {
  accept: string; onFile: (file: File) => void; children: ReactNode; disabled?: Blocked; variant?: keyof typeof VARIANTS
}) {
  const { over, take, handlers } = useFileDrop(accept, onFile, disabled)
  return (
    <label {...handlers} title={typeof disabled === 'string' ? disabled : undefined}
      className={`drop-zone inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${VARIANTS[variant]} ${over ? 'ring-2 ring-indigo-400' : ''} ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
      {children}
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
    <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-lg border-2 border-dashed border-indigo-500 bg-indigo-50/90 p-4 text-center text-sm font-medium text-indigo-700">
      {blocked ? (typeof blocked === 'string' ? blocked : '现在不能上传') : `松开即可上传${what}`}
    </div>
  )
  if (clickable && !blocked) {
    return (
      <label {...handlers} className={`drop-zone relative block cursor-pointer rounded-lg ${className}`}>
        {children}
        <HiddenInput accept={accept} take={take} />
        {overlay}
      </label>
    )
  }
  return <div {...handlers} className={`drop-zone relative rounded-lg ${className}`}>{children}{overlay}</div>
}

// ---------- 全局提示与拖放兜底 ----------

let showToast: ((text: string) => void) | null = null
export function toast(text: string) {
  if (showToast) showToast(text)
  else alert(text)
}

/** 挂在页面根部：文件拖到上传区域以外时不让浏览器把文件直接打开，并标出所有能放的区域。 */
export function DropGuard() {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let hide: ReturnType<typeof setTimeout> | undefined
    let idle: ReturnType<typeof setTimeout> | undefined
    showToast = message => { setText(message); clearTimeout(hide); hide = setTimeout(() => setText(null), 5000) }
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
  if (!text) return null
  return (
    <div role="alert" className="fixed bottom-6 left-1/2 z-50 max-w-lg -translate-x-1/2 rounded-lg bg-zinc-900 px-4 py-2.5 text-sm text-white shadow-lg">
      {text}
    </div>
  )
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

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="text-zinc-600">{label}</span>
      {children}
      {hint && <span className="block text-xs text-zinc-400">{hint}</span>}
    </label>
  )
}

export const inputClass = 'w-full rounded-md border border-zinc-300 px-2 py-1 text-sm focus:border-indigo-400 focus:outline-none'
