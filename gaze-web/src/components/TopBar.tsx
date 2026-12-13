import { Link, useLocation } from 'react-router-dom'
import { Eye, LayoutGrid } from './icons'

/** 贴在屏幕顶端的标签栏：点 Logo 回主页（开屏），「工作台」是项目列表，打开项目时保持高亮。 */
export function TopBar() {
  const { pathname } = useLocation()
  const workbench = pathname === '/workbench' || pathname.startsWith('/p/')
  return (
    <header className="relative z-40 flex h-12 shrink-0 items-center gap-5 border-b border-line bg-surface/85 px-4 backdrop-blur-md">
      <Link to="/" className="flex items-center gap-2 rounded-lg transition-opacity hover:opacity-80" title="回到主页">
        <span className="grid size-7 place-items-center rounded-lg bg-accent text-white"><Eye size={16} /></span>
        <span className="text-[15px] font-semibold tracking-tight">Gaze Web</span>
      </Link>
      <nav className="flex h-full items-stretch" aria-label="页面">
        <Link to="/workbench" aria-current={workbench ? 'page' : undefined}
          className={`relative flex items-center gap-1.5 px-3 text-sm transition-colors after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full ${
            workbench ? 'font-medium text-accent after:bg-accent' : 'text-ink-2 after:bg-transparent hover:text-ink'}`}>
          <LayoutGrid size={15} />工作台
        </Link>
      </nav>
    </header>
  )
}
