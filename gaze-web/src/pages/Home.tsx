import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, ExternalLink, Eye } from '../components/icons'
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
/** 第一个角色显示出来后，过这么久在后台预加载其余角色 */
const PRELOAD_AFTER_MS = 1500

/**
 * 主页（开屏）：示例成品铺满整屏，不滚动，没有顶部标签栏。
 *
 * - 图集页要等图片解码、渲染器就绪后才切进展示模式，之前显示的是调试界面，所以等它真正进入展示模式再显示。
 * - 加载过的角色留在页面里（隐藏），切回去只是淡入淡出，不重新加载。
 * - 第一个角色显示后在后台预加载其余角色；鼠标移到切换按钮上时立即开始预加载。
 */
export default function Home() {
  const navigate = useNavigate()
  const [current, setCurrent] = useState<CharacterKey>(() => {
    const saved = localStorage.getItem(STORAGE_KEY)
    return CHARACTERS.find(item => item.key === saved)?.key ?? CHARACTERS[0].key
  })
  /** 已经放进页面的角色（加载中或已就绪），放进去就不再拿掉 */
  const [mounted, setMounted] = useState<CharacterKey[]>(() => [current])
  /** 已进入展示模式的角色 */
  const [ready, setReady] = useState<CharacterKey[]>([])
  /** 正在显示的角色 */
  const [visible, setVisible] = useState<CharacterKey | null>(null)
  /** 淡入期间垫在下面的旧角色 */
  const [previous, setPrevious] = useState<CharacterKey | null>(null)
  const cleanups = useRef(new Map<string, () => void>())
  const fadeTimer = useRef(0)
  useEffect(() => () => { cleanups.current.forEach(cleanup => cleanup()); window.clearTimeout(fadeTimer.current) }, [])

  const mount = (keys: readonly CharacterKey[]) =>
    setMounted(list => (keys.every(key => list.includes(key)) ? list : [...list, ...keys.filter(key => !list.includes(key))]))
  const preloadAll = () => mount(CHARACTERS.map(item => item.key))

  const pick = (key: CharacterKey) => {
    if (key === current) return
    setCurrent(key)
    mount([key])
    localStorage.setItem(STORAGE_KEY, key)
  }

  // 选中的角色就绪了就换上去：旧角色垫在下面，新角色从上面淡入
  useEffect(() => {
    if (current === visible || !ready.includes(current)) return
    setPrevious(visible)
    setVisible(current)
    // 计时器不放在 effect 的清理里：visible 一变 effect 就会重跑，会把它提前清掉
    window.clearTimeout(fadeTimer.current)
    fadeTimer.current = window.setTimeout(() => setPrevious(null), FADE_MS + 100)
  }, [current, visible, ready])

  // 第一个角色显示出来以后，空闲时预加载其余角色
  const shownOnce = visible !== null
  useEffect(() => {
    if (!shownOnce) return
    const timer = window.setTimeout(preloadAll, PRELOAD_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [shownOnce]) // eslint-disable-line react-hooks/exhaustive-deps

  // 开屏只看效果：藏掉展示模式自带的「调试」切换和左下角背景统计面板（同源页面，可以直接加样式），
  // 然后等 body 带上 view（进入展示模式）
  const watch = (key: CharacterKey, frame: HTMLIFrameElement) => {
    cleanups.current.get(key)?.()
    const done = () => setReady(list => (list.includes(key) ? list : [...list, key]))
    let doc: Document | null = null
    try { doc = frame.contentDocument } catch { /* 拿不到文档时直接显示 */ }
    if (!doc?.body) { done(); return }
    const style = doc.createElement('style')
    style.textContent = '#mode-toggle, #view-panel { display: none !important; }'
    doc.head.append(style)
    const body = doc.body
    let timer = 0
    const observer = new MutationObserver(() => check())
    const finish = () => { observer.disconnect(); window.clearTimeout(timer); cleanups.current.delete(key) }
    // 进入展示模式后再等一帧，让它按展示模式的布局画出来
    const check = () => { if (body.classList.contains('view')) { finish(); requestAnimationFrame(done) } }
    observer.observe(body, { attributes: true, attributeFilter: ['class'] })
    timer = window.setTimeout(() => { finish(); done() }, 15_000) // 万一一直没进展示模式，也别一直空着
    cleanups.current.set(key, finish)
    check()
  }

  /** 已经点了别的角色、新角色还没就绪（已就绪的角色下一帧就换上，不显示加载提示） */
  const switching = visible !== null && current !== visible && !ready.includes(current)
  return (
    <section className="relative h-full min-h-[480px] overflow-hidden bg-[#c6c6dc]">
      {mounted.map(key => {
        // 切换中旧角色淡一些，表示正在换；其余加载好的角色隐藏待命
        const opacity = key === visible ? (switching ? 0.45 : 1) : key === previous ? 0.45 : 0
        return (
          <iframe key={key} src={pageOf(key)} title="示例成品" onLoad={event => watch(key, event.currentTarget)}
            style={{
              zIndex: key === visible ? 2 : key === previous ? 1 : 0, opacity,
              visibility: opacity ? 'visible' : 'hidden',
              transition: `opacity ${FADE_MS}ms, visibility ${FADE_MS}ms`,
            }}
            className={`absolute inset-0 h-full w-full border-0 ${key === visible ? '' : 'pointer-events-none'}`} />
        )
      })}
      <div className={`pointer-events-none absolute inset-0 z-[3] grid place-items-center transition-opacity duration-300 ${visible === null || switching ? 'opacity-100' : 'opacity-0'}`}
        role="status" aria-live="polite">
        <span className="flex items-center gap-2.5 rounded-full bg-white/80 py-2 pl-2.5 pr-4 text-sm text-ink-2 shadow-card backdrop-blur-md">
          <span className="size-4 animate-spin rounded-full border-2 border-accent/25 border-t-accent" />
          {visible === null ? '正在加载示例' : '正在切换角色'}
        </span>
      </div>

      {/* 浮在画面上的控件。容器不接收指针，鼠标在空白处时画面照常跟随 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-2.5 rounded-full bg-white/70 py-1.5 pl-1.5 pr-4 shadow-card backdrop-blur-md">
          <span className="grid size-8 place-items-center rounded-full bg-accent text-white"><Eye size={17} /></span>
          <span className="text-[15px] font-semibold tracking-tight">Gaze Web</span>
        </div>
        <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-white/70 p-1 shadow-card backdrop-blur-md" role="group" aria-label="切换示例角色"
          onPointerEnter={preloadAll} onFocus={preloadAll}>
          {CHARACTERS.map(item => {
            const active = current === item.key
            const loading = active && switching
            return (
              <button key={item.key} type="button" onClick={() => pick(item.key)} aria-pressed={active} aria-label={item.label} title={item.label}
                aria-busy={loading || undefined}
                className={`relative grid size-10 place-items-center rounded-full transition-all ${active ? 'bg-white shadow-sm' : 'hover:bg-white/60'}`}>
                <img src={`./showcase/${item.key}/assets/neutral.webp`} alt=""
                  className={`size-8 rounded-full object-cover object-top ring-2 transition-all ${
                    loading ? 'ring-accent/20' : active ? 'ring-accent' : 'ring-transparent grayscale-[40%] hover:grayscale-0'}`} />
                {/* 加载中：头像外圈转一段弧 */}
                {loading && <span className="absolute inset-[3px] animate-spin rounded-full border-2 border-transparent border-t-accent border-r-accent" />}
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
