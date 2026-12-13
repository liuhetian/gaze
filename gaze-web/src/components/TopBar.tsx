import { Link, useLocation } from 'react-router-dom'
import { Eye, House, LayoutGrid } from './icons'

/** 贴在屏幕顶端的标签栏：主页（开屏）和工作台（项目列表）。打开项目时工作台标签保持高亮。 */
export function TopBar() {
  const { pathname } = useLocation()
  const tabs = [
    { to: '/', label: '主页', icon: <House size={15} />, active: pathname === '/' },
    { to: '/workbench', label: '工作台', icon: <LayoutGrid size={15} />, active: pathname === '/workbench' || pathname.startsWith('/p/') },
  ]
  return (
    <header className="relative z-40 flex h-12 shrink-0 items-center gap-5 border-b border-line bg-surface/85 px-4 backdrop-blur-md">
      <Link to="/" className="flex items-center gap-2" title="Gaze Web">
        <span className="grid size-7 place-items-center rounded-lg bg-accent text-white"><Eye size={16} /></span>
        <span className="text-[15px] font-semibold tracking-tight">Gaze Web</span>
      </Link>
      <nav className="flex h-full items-stretch gap-1" aria-label="页面">
        {tabs.map(tab => (
          <Link key={tab.to} to={tab.to} aria-current={tab.active ? 'page' : undefined}
            className={`relative flex items-center gap-1.5 px-3 text-sm transition-colors after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full ${
              tab.active ? 'font-medium text-accent after:bg-accent' : 'text-ink-2 after:bg-transparent hover:text-ink'}`}>
            {tab.icon}{tab.label}
          </Link>
        ))}
      </nav>
    </header>
  )
}
