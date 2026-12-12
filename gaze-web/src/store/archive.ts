// 导出：最终图集 zip（交付用）；项目包 zip（备份、换机器、给别人）。
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import type { FileMap } from '../engine/protocol'
import { newId } from '../util'
import * as db from './db'
import type { Project } from './types'

async function bytes(blob: Blob) {
  return new Uint8Array(await blob.arrayBuffer())
}

/** 图集目录打成 zip，解压后是可以直接放上静态服务器的 gaze-atlas/。 */
export async function zipAtlas(files: FileMap): Promise<Blob> {
  const entries: Zippable = {}
  for (const [path, blob] of Object.entries(files)) entries[`gaze-atlas/${path}`] = [await bytes(blob), { level: 0 }]
  return new Blob([zipSync(entries) as BlobPart], { type: 'application/zip' })
}

// 项目包：project.json + 每个存储值。值里的 Blob 换成 {"$blob": 路径}，其余照存 JSON。
const PACK_VERSION = 1

export async function exportProject(project: Project): Promise<Blob> {
  const entries: Zippable = {}
  const values: Record<string, unknown> = {}
  let counter = 0
  const encode = async (value: unknown): Promise<unknown> => {
    if (value instanceof Blob) {
      const path = `blobs/${counter++}`
      entries[path] = [await bytes(value), { level: 0 }]
      return { $blob: path, type: value.type }
    }
    if (Array.isArray(value)) return Promise.all(value.map(encode))
    if (value && typeof value === 'object') {
      const result: Record<string, unknown> = {}
      for (const [key, item] of Object.entries(value)) result[key] = await encode(item)
      return result
    }
    return value
  }
  for (const key of await db.keysOf(project.id)) {
    values[key.slice(project.id.length + 1)] = await encode(await db.getValue(key))
  }
  entries['project.json'] = strToU8(JSON.stringify({ version: PACK_VERSION, project, values }))
  return new Blob([zipSync(entries) as BlobPart], { type: 'application/zip' })
}

/** 导入为一个新项目（新 id），不覆盖已有项目。 */
export async function importProject(file: Blob): Promise<Project> {
  const archive = unzipSync(await bytes(file))
  if (!archive['project.json']) throw new Error('这不是 Gaze Web 的项目包')
  const { version, project, values } = JSON.parse(strFromU8(archive['project.json']))
  if (version !== PACK_VERSION) throw new Error(`项目包版本 ${version} 不受支持`)
  const decode = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(decode)
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>
      if (typeof record.$blob === 'string') return new Blob([archive[record.$blob] as BlobPart], { type: String(record.type ?? '') })
      return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, decode(item)]))
    }
    return value
  }
  const imported: Project = { ...project, id: newId(), name: project.name + '（导入）', updatedAt: Date.now() }
  for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
    await db.putValue(`${imported.id}/${key}`, decode(value))
  }
  await db.putProject(imported)
  return imported
}
