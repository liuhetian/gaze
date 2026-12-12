// 构建链：每一步在 Pyodide 里跑一个 src/engine/py 下的脚本。
// pack_atlas → attach_idle →（九宫格 → 回正视频）→ attach_return → matte
// 每级输出按「输入 + 参数」的哈希命名，参数没变的级直接复用。
import { DIRECTIONS } from '../core/motion'
import { boardsSignature, carryOver, type Plan } from '../core/plan'
import { runScript } from '../engine/client'
import type { FileMap } from '../engine/protocol'
import { digest } from '../util'
import * as db from './db'
import { currentProject, useProject } from './project'
import type { FramesMeta, IdleSettings, Project } from './types'

const update = (change: (draft: Project) => void) => useProject.getState().update(change)

// ---------- 文件 ----------

export async function saveFile(name: string, blob: Blob) {
  const project = currentProject()
  await db.putValue(db.fileKey(project.id, name), blob)
  return update(draft => { draft.files[name] = { name, size: blob.size, type: blob.type, at: Date.now() } })
}

export async function readFile(name: string): Promise<Blob> {
  const blob = await db.getValue<Blob>(db.fileKey(currentProject().id, name))
  if (!blob) throw new Error(`缺少文件 ${name}`)
  return blob
}

export async function readBuild(build: string): Promise<db.StoredBuild> {
  const stored = await db.getValue<db.StoredBuild>(db.buildKey(currentProject().id, build))
  if (!stored) throw new Error(`缺少构建结果 ${build}，请重新构建`)
  return stored
}

/** 取出 prefix 目录下的文件，路径去掉 prefix，可选再加上 into 前缀。 */
function subtree(files: FileMap, prefix: string, into = ''): FileMap {
  const result: FileMap = {}
  for (const [path, blob] of Object.entries(files)) {
    if (path.startsWith(prefix + '/')) result[into + path.slice(prefix.length + 1)] = blob
  }
  return result
}

async function script(label: string, name: string, argv: (string | number)[], files: FileMap, onLog?: (line: string) => void) {
  const result = await runScript({ label, script: name, argv, files, collect: ['out'], onLog })
  return { ...result, files: subtree(result.files, 'out') }
}

/** 有缓存就复用，没有就跑 make() 并存下来。 */
async function cached(build: string, make: () => Promise<{ files: FileMap; log: string[]; ms: number }>) {
  const key = db.buildKey(currentProject().id, build)
  const existing = await db.getValue<db.StoredBuild>(key)
  if (existing) return existing
  const made = await make()
  const stored = { files: made.files, log: made.log, ms: made.ms }
  await db.putValue(key, stored)
  return stored
}

// ---------- 抽帧 ----------

export async function extractVideo(kind: 'orbit' | 'return', onLog?: (line: string) => void) {
  const project = currentProject()
  const video = `${kind}.mp4`
  const files: FileMap = { [video]: await readFile(video) }
  const argv: (string | number)[] = [video, 'out']
  if (kind === 'orbit') {
    argv.push('--clean', '--analyze')
    if (project.files['front.png']) { files['front.png'] = await readFile('front.png'); argv.push('--reference', 'front.png') }
  }
  const result = await script(kind === 'orbit' ? '环转视频抽帧' : '回正视频抽帧', 'studio_frames.py', argv, files, onLog)
  const meta: FramesMeta = JSON.parse(await result.files['meta.json'].text())
  const frames = Object.keys(result.files).filter(path => path.startsWith('frames/')).sort()
    .map(path => new Blob([result.files[path]], { type: 'image/jpeg' }))
  await db.putValue(db.framesKey(project.id, kind), { frames } satisfies db.StoredFrames)
  return update(draft => {
    if (kind === 'orbit') draft.orbitMeta = meta
    else draft.returnMeta = meta
  })
}

export async function readFrames(kind: 'orbit' | 'return'): Promise<Blob[]> {
  const stored = await db.getValue<db.StoredFrames>(db.framesKey(currentProject().id, kind))
  return stored?.frames ?? []
}

// ---------- 第一步：平视图 ----------

export async function composeFront(onLog?: (line: string) => void) {
  const { compose } = currentProject().front
  const result = await script('合成平视图', 'compose_bust.py', [
    'bust.png', '-o', 'out/front.png', '--ratio', compose.ratio, '--background', compose.background,
    '--top', compose.top, '--width', compose.width, '--shift-x', compose.shiftX,
  ], { 'bust.png': await readFile('bust.png') }, onLog)
  await saveFile('front.png', new Blob([result.files['front.png']], { type: 'image/png' }))
  // 第一行是输出路径，后面是留白、占宽的报告和提示
  return update(draft => { draft.front.report = result.log.slice(1) })
}

export async function makeFraming() {
  const { framing } = currentProject().front
  const result = await script('生成构图参考图', 'make_framing.py', ['--ratio', framing.ratio, '--background', framing.background, '-o', 'out'], {})
  const name = Object.keys(result.files).find(path => path.endsWith('.png'))
  if (!name) throw new Error('make_framing.py 没有输出 PNG')
  return saveFile('framing.png', new Blob([result.files[name]], { type: 'image/png' }))
}

// ---------- 第三步：打包外圈 + 接入待机 ----------

function idleFlags(idle: IdleSettings): (string | number)[] {
  const flags: (string | number)[] = []
  if (idle.peak != null) flags.push('--peak', idle.peak)
  if (idle.blink?.length) flags.push('--blink', ...idle.blink)
  if (idle.deepFrames?.length) flags.push('--deep-frames', ...idle.deepFrames)
  if (idle.amount != null) flags.push('--amount', idle.amount)
  if (idle.periodMs != null) flags.push('--period-ms', idle.periodMs)
  if (idle.midAmount != null) flags.push('--mid-amount', idle.midAmount)
  if (idle.mix) flags.push('--mix', ...idle.mix)
  if (idle.noBreath) flags.push('--no-breath')
  if (idle.noBlink) flags.push('--no-blink')
  if (idle.noDeep) flags.push('--no-deep')
  return flags
}

/** 记一个 plan 版本并打包，随后接入待机。 */
export async function commitPlan(plan: Plan, note: string, onLog?: (line: string) => void) {
  await update(draft => {
    draft.plan = plan
    draft.revisions.unshift({ plan, note, at: Date.now() })
    draft.revisions = draft.revisions.slice(0, 30)
  })
  return buildOrbit(onLog)
}

export async function buildOrbit(onLog?: (line: string) => void) {
  const project = currentProject()
  const plan = project.plan
  if (!plan) throw new Error('还没有 plan，先选帧')
  const front = project.files['front.png']
  const packId = 'pack-' + digest(plan, project.files['orbit.mp4']?.at, front?.at)
  const pack = await cached(packId, async () => {
    const files: FileMap = {
      'orbit.mp4': await readFile('orbit.mp4'),
      'plan.json': new Blob([JSON.stringify(plan, null, 1)]),
    }
    const argv: (string | number)[] = ['orbit.mp4', 'plan.json', 'out']
    if (front) { files['front.png'] = await readFile('front.png'); argv.push('--reference', 'front.png') }
    return script('打包外圈图集', 'pack_atlas.py', argv, files, onLog)
  })

  let orbit = packId
  let idleError: string | undefined
  let idleLog: string[] | undefined
  if (project.idle.enabled) {
    const flags = idleFlags(project.idle)
    const idleId = 'idle-' + digest(packId, flags)
    try {
      const idle = await cached(idleId, async () => script('接入待机', 'attach_idle.py', ['atlas', 'orbit.mp4', 'out', ...flags], {
        ...prefixed(pack.files, 'atlas'),
        'orbit.mp4': await readFile('orbit.mp4'),
      }, onLog))
      orbit = idleId
      idleLog = idle.log
    } catch (error) {
      idleError = error instanceof Error ? error.message : String(error)
    }
  }
  return update(draft => {
    draft.builds.pack = packId
    draft.builds.orbit = orbit
    draft.builds.idleError = idleError
    draft.builds.idleLog = idleLog
  })
}

function prefixed(files: FileMap, prefix: string): FileMap {
  return Object.fromEntries(Object.entries(files).map(([path, blob]) => [`${prefix}/${path}`, blob]))
}

/** 选帧改了以后重新生成 plan：外圈没变就沿用已有的加密和禁停。 */
export function planFromSelection(next: Plan) {
  return carryOver(next, currentProject().plan)
}

// ---------- 第四步：回正九宫格 ----------

export async function makeBoards() {
  const project = currentProject()
  if (!project.builds.orbit || !project.plan) throw new Error('先打包环转图集')
  const orbit = await readBuild(project.builds.orbit)
  const poses: FileMap = {}
  for (const name of ['center', ...DIRECTIONS]) {
    const blob = orbit.files[`poses/${name}.png`]
    if (!blob) throw new Error(`图集里缺少 poses/${name}.png`)
    poses[`poses/${name}.png`] = blob
  }
  const result = await script('生成回正九宫格', 'make_boards.py', ['poses', 'out'], poses)
  await saveFile('board-first.png', new Blob([result.files['回正首图.png']], { type: 'image/png' }))
  await saveFile('board-last.png', new Blob([result.files['回正尾图.png']], { type: 'image/png' }))
  return update(draft => { draft.builds.boardsSignature = boardsSignature(project.plan!) })
}

/** 九宫格（以及据此生成的回正视频）是否还对得上当前的主姿态。 */
export function boardsFresh(project: Project) {
  return !!project.plan && !!project.builds.boardsSignature && project.builds.boardsSignature === boardsSignature(project.plan)
}

// ---------- 第五步：回正 + 抠图 ----------

export async function buildFinal(onLog?: (line: string) => void) {
  const project = currentProject()
  if (!project.builds.orbit) throw new Error('先打包环转图集')
  if (!project.files['return.mp4']) throw new Error('先上传回正视频')
  if (!boardsFresh(project)) throw new Error('外圈的主姿态变了，回正视频对不上，请重新生成九宫格和回正视频')
  const { count, frames, matte } = project.final
  const overrides = Object.fromEntries(Object.entries(frames).filter(([, list]) => list?.length))
  const orbit = await readBuild(project.builds.orbit)
  const returnId = 'return-' + digest(project.builds.orbit, count, overrides, project.files['return.mp4'].at)
  const turned = await cached(returnId, async () => {
    const files: FileMap = { ...prefixed(orbit.files, 'atlas'), 'return.mp4': await readFile('return.mp4') }
    const argv: (string | number)[] = ['atlas', 'return.mp4', 'out', '--count', count]
    if (Object.keys(overrides).length) { files['frames.json'] = new Blob([JSON.stringify(overrides)]); argv.push('--frames', 'frames.json') }
    return script('接入回正', 'attach_return.py', argv, files, onLog)
  })
  let final = returnId
  let matteError: string | undefined
  if (matte.enabled) {
    const flags: (string | number)[] = []
    if (matte.near != null) flags.push('--near', matte.near)
    if (matte.far != null) flags.push('--far', matte.far)
    if (matte.color) flags.push('--color', matte.color)
    const matteId = 'matte-' + digest(returnId, flags)
    try {
      await cached(matteId, async () => script('抠图', 'matte.py', ['atlas', 'out', ...flags, '--source', 'orbit.mp4', 'return.mp4'], {
        ...prefixed(turned.files, 'atlas'), 'orbit.mp4': await readFile('orbit.mp4'), 'return.mp4': await readFile('return.mp4'),
      }, onLog))
      final = matteId
    } catch (error) {
      matteError = error instanceof Error ? error.message : String(error)
    }
  }
  return update(draft => {
    draft.builds.return = returnId
    draft.builds.final = final
    draft.builds.matteError = matteError
  })
}

/** 最终图集是基于哪个环转图集做的（构建号里带不出来，查回正那一级的输入）。 */
export function finalOutdated(project: Project) {
  if (!project.builds.final || !project.builds.orbit) return false
  const { count, frames } = project.final
  const overrides = Object.fromEntries(Object.entries(frames).filter(([, list]) => list?.length))
  return project.builds.return !== 'return-' + digest(project.builds.orbit, count, overrides, project.files['return.mp4']?.at)
}

// ---------- 清理 ----------

/** 删掉当前项目里没被引用的构建结果。 */
export async function pruneBuilds() {
  const project = currentProject()
  const keep = new Set(Object.values(project.builds).filter((value): value is string => typeof value === 'string'))
  let removed = 0
  for (const key of await db.keysOf(project.id)) {
    const [, kind, build] = key.split('/')
    if (kind === 'build' && !keep.has(build)) { await db.deleteValue(key); removed++ }
  }
  return removed
}
