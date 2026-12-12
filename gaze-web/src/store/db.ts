// IndexedDB：项目元数据一个 store，文件和构建结果一个 store。数据只在这台机器的这个浏览器里。
import { type IDBPDatabase, openDB } from 'idb'
import type { FileMap } from '../engine/protocol'
import type { Project } from './types'

let opening: Promise<IDBPDatabase> | null = null

function database() {
  opening ??= openDB('gaze-web', 1, {
    upgrade(db) {
      db.createObjectStore('projects', { keyPath: 'id' })
      db.createObjectStore('blobs')
    },
  })
  return opening
}

export async function listProjects(): Promise<Project[]> {
  const all = (await (await database()).getAll('projects')) as Project[]
  return all.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getProject(id: string): Promise<Project | undefined> {
  return (await database()).get('projects', id)
}

export async function putProject(project: Project) {
  await (await database()).put('projects', project)
}

export async function deleteProject(id: string) {
  const db = await database()
  const tx = db.transaction(['projects', 'blobs'], 'readwrite')
  await tx.objectStore('projects').delete(id)
  const blobs = tx.objectStore('blobs')
  for (const key of await blobs.getAllKeys(IDBKeyRange.bound(`${id}/`, `${id}/￿`))) await blobs.delete(key)
  await tx.done
}

// ---- 键：{项目}/file/{名称} 单个文件；{项目}/frames/{orbit|return} 抽帧；{项目}/build/{构建号} 构建结果 ----

export async function putValue(key: string, value: unknown) {
  await (await database()).put('blobs', value, key)
}

export async function getValue<T>(key: string): Promise<T | undefined> {
  return (await database()).get('blobs', key)
}

export async function deleteValue(key: string) {
  await (await database()).delete('blobs', key)
}

export async function keysOf(projectId: string): Promise<string[]> {
  return (await (await database()).getAllKeys('blobs', IDBKeyRange.bound(`${projectId}/`, `${projectId}/￿`))) as string[]
}

export const fileKey = (projectId: string, name: string) => `${projectId}/file/${name}`
export const framesKey = (projectId: string, video: 'orbit' | 'return') => `${projectId}/frames/${video}`
export const buildKey = (projectId: string, build: string) => `${projectId}/build/${build}`

export interface StoredFrames { frames: Blob[] }
export interface StoredBuild { files: FileMap; log: string[]; ms: number }

/** 估算本项目占用的存储（字节）。 */
export async function projectSize(projectId: string): Promise<number> {
  let total = 0
  const add = (value: unknown): void => {
    if (value instanceof Blob) total += value.size
    else if (Array.isArray(value)) value.forEach(add)
    else if (value && typeof value === 'object') Object.values(value).forEach(add)
  }
  for (const key of await keysOf(projectId)) add(await getValue(key))
  return total
}
