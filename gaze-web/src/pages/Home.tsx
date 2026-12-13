import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, ExternalLink } from '../components/icons'
import { Button } from '../components/ui'

/** 开屏角色：public/showcase/ 下每个目录是一份最终图集，用展示模式嵌入。 */
const CHARACTERS = [
  { key: 'test3', label: 'test3' },
  { key: 'test1', label: 'test1' },
] as const
type CharacterKey = typeof CHARACTERS[number]['key']
const STORAGE_KEY = 'gaze:splash'
const pageOf = (key: CharacterKey) => `./showcase/${key}/index.html#view`

/** 主页：示例成品铺满标签栏以下的整块区域，不滚动。 */
export default function Home() {
  const navigate = useNavigate()
  const [current, setCurrent] = useState<CharacterKey>(() => {
    const saved = localStorage.getItem(STORAGE_KEY)
    return CHARACTERS.find(item => item.key === saved)?.key ?? CHARACTERS[0].key
  })
  const [shown, setShown] = useState(false)
  const pick = (key: CharacterKey) => {
    if (key === current) return
    setShown(false)
    setCurrent(key)
    localStorage.setItem(STORAGE_KEY, key)
  }
  // 开屏只看效果：藏掉展示模式自带的「调试」切换和左下角背景统计面板（同源页面，可以直接加样式）
  const tidy = (frame: HTMLIFrameElement) => {
    try {
      const style = frame.contentDocument!.createElement('style')
      style.textContent = '#mode-toggle, #view-panel { display: none !important; }'
      frame.contentDocument!.head.append(style)
    } catch { /* 拿不到文档时保持原样 */ }
    setShown(true)
  }

  return (
    <section className="relative h-full min-h-[480px] overflow-hidden bg-[#c6c6dc]">
      <iframe key={current} src={pageOf(current)} title="示例成品" onLoad={event => tidy(event.currentTarget)}
        className={`absolute inset-0 h-full w-full border-0 transition-opacity duration-500 ${shown ? 'opacity-100' : 'opacity-0'}`} />

      {/* 浮在画面上的控件。容器不接收指针，鼠标在空白处时画面照常跟随 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-end p-5">
        <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-white/70 p-1 shadow-card backdrop-blur-md" role="group" aria-label="切换开屏角色">
          {CHARACTERS.map(item => (
            <button key={item.key} type="button" onClick={() => pick(item.key)} aria-pressed={current === item.key}
              className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-3.5 text-sm font-medium transition-all ${
                current === item.key ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:bg-white/60'}`}>
              <img src={`./showcase/${item.key}/assets/neutral.webp`} alt=""
                className={`size-7 rounded-full object-cover object-top ring-2 transition-all ${current === item.key ? 'ring-accent' : 'ring-transparent grayscale-[40%]'}`} />
              {item.label}
            </button>
          ))}
          <a href={pageOf(current)} target="_blank" rel="noreferrer" title="新窗口打开" aria-label="新窗口打开"
            className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-white/60 hover:text-accent">
            <ExternalLink size={15} />
          </a>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 p-8">
        <p className="rounded-full bg-white/60 px-3.5 py-1 text-xs text-ink-2 backdrop-blur-md">在画面上移动鼠标，看目光跟随</p>
        <Button variant="primary" className="pointer-events-auto rounded-full px-5 shadow-lg" iconRight={<ArrowRight size={15} />} onClick={() => navigate('/workbench')}>
          进入工作台
        </Button>
      </div>
    </section>
  )
}
