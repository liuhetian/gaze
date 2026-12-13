import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, ExternalLink } from '../components/icons'
import { Button } from '../components/ui'

/** 开屏角色：public/showcase/ 下每个目录是一份最终图集，用展示模式嵌入。目录名是中性编号，不露内部测试编号。 */
const CHARACTERS = [
  { key: '1', label: '角色 1' },
  { key: '2', label: '角色 2' },
] as const
type CharacterKey = typeof CHARACTERS[number]['key']
const STORAGE_KEY = 'gaze:splash'
const pageOf = (key: CharacterKey) => `./showcase/${key}/index.html#view`
const FADE_MS = 500

/**
 * 主页：示例成品铺满标签栏以下的整块区域，不滚动。
 * 图集页要等图片解码、渲染器就绪后才切进展示模式，之前显示的是调试界面，
 * 所以等它真正进入展示模式再显示；切角色时旧角色留在下面，新角色就绪后淡入盖住。
 */
export default function Home() {
  const navigate = useNavigate()
  const [current, setCurrent] = useState<CharacterKey>(() => {
    const saved = localStorage.getItem(STORAGE_KEY)
    return CHARACTERS.find(item => item.key === saved)?.key ?? CHARACTERS[0].key
  })
  /** 已经就绪、正在显示的角色 */
  const [visible, setVisible] = useState<CharacterKey | null>(null)
  /** 淡入期间垫在下面的旧角色 */
  const [previous, setPrevious] = useState<CharacterKey | null>(null)
  const latest = useRef({ current, visible })
  latest.current = { current, visible }
  const cleanups = useRef(new Map<string, () => void>())
  useEffect(() => () => cleanups.current.forEach(cleanup => cleanup()), [])

  const pick = (key: CharacterKey) => {
    if (key === current) return
    setCurrent(key)
    localStorage.setItem(STORAGE_KEY, key)
  }

  const ready = (key: CharacterKey) => {
    const { current: wanted, visible: shown } = latest.current
    if (key !== wanted || key === shown) return
    setPrevious(shown)
    setVisible(key)
    window.setTimeout(() => setPrevious(value => (value === shown ? null : value)), FADE_MS + 100)
  }

  // 开屏只看效果：藏掉展示模式自带的「调试」切换和左下角背景统计面板（同源页面，可以直接加样式）
  const watch = (key: CharacterKey, frame: HTMLIFrameElement) => {
    cleanups.current.get(key)?.()
    let doc: Document | null = null
    try { doc = frame.contentDocument } catch { /* 拿不到文档时直接显示 */ }
    if (!doc?.body) { ready(key); return }
    const style = doc.createElement('style')
    style.textContent = '#mode-toggle, #view-panel { display: none !important; }'
    doc.head.append(style)
    const body = doc.body
    let timer = 0
    const observer = new MutationObserver(() => check())
    const finish = () => { observer.disconnect(); window.clearTimeout(timer); cleanups.current.delete(key) }
    // 进入展示模式后再等一帧，让它按展示模式的布局画出来
    const check = () => { if (body.classList.contains('view')) { finish(); requestAnimationFrame(() => ready(key)) } }
    observer.observe(body, { attributes: true, attributeFilter: ['class'] })
    timer = window.setTimeout(() => { finish(); ready(key) }, 15_000) // 万一一直没进展示模式，也别一直空着
    cleanups.current.set(key, finish)
    check()
  }

  const frames = [...new Set([previous, visible, current].filter((key): key is CharacterKey => key !== null))]
  return (
    <section className="relative h-full min-h-[480px] overflow-hidden bg-[#c6c6dc]">
      {frames.map(key => {
        const shown = key === visible || key === previous
        return (
          <iframe key={key} src={pageOf(key)} title="示例成品" onLoad={event => watch(key, event.currentTarget)}
            style={{ zIndex: key === visible ? 2 : key === previous ? 1 : 0, transitionDuration: `${FADE_MS}ms` }}
            className={`absolute inset-0 h-full w-full border-0 transition-opacity ${shown ? 'opacity-100' : 'pointer-events-none opacity-0'} ${key === previous ? 'pointer-events-none' : ''}`} />
        )
      })}
      {visible === null && (
        <div className="absolute inset-0 grid place-items-center">
          <span className="size-6 animate-spin rounded-full border-2 border-accent/30 border-t-accent" aria-label="加载示例" />
        </div>
      )}

      {/* 浮在画面上的控件。容器不接收指针，鼠标在空白处时画面照常跟随 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-end p-5">
        <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-white/70 p-1 shadow-card backdrop-blur-md" role="group" aria-label="切换示例角色">
          {CHARACTERS.map(item => {
            const active = current === item.key
            return (
              <button key={item.key} type="button" onClick={() => pick(item.key)} aria-pressed={active} aria-label={item.label} title={item.label}
                className={`grid size-10 place-items-center rounded-full transition-all ${active ? 'bg-white shadow-sm' : 'hover:bg-white/60'}`}>
                <img src={`./showcase/${item.key}/assets/neutral.webp`} alt=""
                  className={`size-8 rounded-full object-cover object-top ring-2 transition-all ${active ? 'ring-accent' : 'ring-transparent grayscale-[40%] hover:grayscale-0'}`} />
              </button>
            )
          })}
          <a href={pageOf(current)} target="_blank" rel="noreferrer" title="新窗口打开" aria-label="新窗口打开"
            className="grid size-10 place-items-center rounded-full text-muted transition-colors hover:bg-white/60 hover:text-accent">
            <ExternalLink size={15} />
          </a>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-3 p-8">
        <p className="rounded-full bg-white/60 px-3.5 py-1 text-xs text-ink-2 backdrop-blur-md">在画面上移动鼠标，看目光跟随</p>
        <Button variant="primary" className="pointer-events-auto rounded-full px-5 shadow-lg" iconRight={<ArrowRight size={15} />} onClick={() => navigate('/workbench')}>
          进入工作台
        </Button>
      </div>
    </section>
  )
}
