import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Route, Routes } from 'react-router-dom'
import { DialogHost, DropGuard } from './components/ui'
import { warmUp } from './engine/client'
import './index.css'
import Projects from './pages/Projects'
import ProjectPage from './pages/ProjectPage'

// 页面一打开就在后台加载计算环境，用户上传、选帧的时候它已经好了
warmUp()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DropGuard />
    <DialogHost />
    <HashRouter>
      <Routes>
        <Route path="/" element={<Projects />} />
        <Route path="/p/:projectId/:step?" element={<ProjectPage />} />
      </Routes>
    </HashRouter>
  </StrictMode>,
)
