import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom'
import { TopBar } from './components/TopBar'
import { DialogHost, DropGuard } from './components/ui'
import './index.css'
import Home from './pages/Home'
import ProjectPage from './pages/ProjectPage'
import Workbench from './pages/Workbench'

// Python 运行时不在这里预热：进入要用它的步骤时才加载（见 ProjectPage）

/** 页面外壳：标签栏在滚动容器外面，始终贴在屏幕顶端；主页（开屏）全屏，不显示标签栏。 */
function Shell() {
  const { pathname } = useLocation()
  return (
    <div className="flex h-dvh flex-col">
      {pathname !== '/' && <TopBar />}
      <main className="min-h-0 flex-1 overflow-auto">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/workbench" element={<Workbench />} />
          <Route path="/p/:projectId/:step?" element={<ProjectPage />} />
        </Routes>
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DropGuard />
    <DialogHost />
    <HashRouter>
      <Shell />
    </HashRouter>
  </StrictMode>,
)
