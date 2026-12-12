// 当前打开的项目。所有修改经 update() 写回 IndexedDB。
import { create } from 'zustand'
import { newId } from '../util'
import * as db from './db'
import { DEFAULT_FINAL, DEFAULT_IDLE, type Project } from './types'

interface ProjectStore {
  project: Project | null
  load: (id: string) => Promise<Project | undefined>
  /** 在副本上修改后保存。返回保存后的项目。 */
  update: (change: (draft: Project) => void) => Promise<Project>
}

export const useProject = create<ProjectStore>((set, get) => ({
  project: null,
  async load(id) {
    const project = await db.getProject(id)
    set({ project: project ?? null })
    return project
  },
  async update(change) {
    const current = get().project
    if (!current) throw new Error('没有打开的项目')
    const draft = structuredClone(current)
    change(draft)
    draft.updatedAt = Date.now()
    await db.putProject(draft)
    // 期间可能又打开了别的项目
    if (get().project?.id === draft.id) set({ project: draft })
    return draft
  },
}))

export const currentProject = () => {
  const project = useProject.getState().project
  if (!project) throw new Error('没有打开的项目')
  return project
}

export async function createProject(name: string): Promise<Project> {
  const now = Date.now()
  const project: Project = {
    id: newId(), name, createdAt: now, updatedAt: now, files: {},
    front: {
      method: 'transparent',
      compose: { ratio: '4:3', background: '#CBCEE2', top: 0.13, width: 0.6, shiftX: 0 },
      framing: { ratio: '4:3', background: '#CBCEE2' },
    },
    revisions: [], idle: DEFAULT_IDLE, final: DEFAULT_FINAL, builds: {},
  }
  await db.putProject(project)
  return project
}
