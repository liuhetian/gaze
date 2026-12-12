import type { Direction } from '../core/motion'
import type { Plan, Selection } from '../core/plan'

export interface StoredFile { name: string; size: number; type: string; at: number }

export interface Suggestion {
  center: number | null
  main: Partial<Record<Direction, number>>
  second_up: number | null
  rest: number | null
  blink?: number
  notes: string[]
}

export interface FramesMeta {
  count: number
  times: number[]
  fps: number
  canvas: [number, number]
  source_size: [number, number]
  bars: { box: number[]; mode: string }
  motion?: number[]
  suggestion?: Suggestion
}

export interface ComposeOptions { ratio: string; background: string; top: number; width: number; shiftX: number }

export interface IdleSettings {
  enabled: boolean
  noBreath: boolean
  noBlink: boolean
  noDeep: boolean
  peak: number | null
  blink: number[] | null
  deepFrames: number[] | null
  amount: number | null
  periodMs: number | null
  midAmount: number | null
  mix: [number, number] | null
}

export interface FinalSettings {
  count: 3 | 5
  /** 手动指定的回正帧：方向 → 递增帧号 */
  frames: Partial<Record<Direction, number[]>>
  matte: { enabled: boolean; near: number | null; far: number | null; color: string }
}

export interface Revision { plan: Plan; note: string; at: number }

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  /** 已上传或生成的单个文件：source.png、bust.png、front.png、orbit.mp4、return.mp4、framing.png、board-first.png、board-last.png */
  files: Record<string, StoredFile>
  front: { method: 'transparent' | 'solid'; compose: ComposeOptions; report?: string[]; framing: { ratio: string; background: string } }
  orbitMeta?: FramesMeta
  returnMeta?: FramesMeta
  selection?: Selection
  plan?: Plan
  revisions: Revision[]
  idle: IdleSettings
  final: FinalSettings
  builds: {
    pack?: string
    /** 环转预览实际用的图集：接入待机成功时是 idle，否则是 pack */
    orbit?: string
    idleError?: string
    idleLog?: string[]
    /** 九宫格是按哪组主姿态做的 */
    boardsSignature?: string
    return?: string
    final?: string
    matteError?: string
  }
}

export const DEFAULT_IDLE: IdleSettings = {
  enabled: true, noBreath: false, noBlink: false, noDeep: false, peak: null, blink: null, deepFrames: null,
  amount: null, periodMs: null, midAmount: null, mix: null,
}

export const DEFAULT_FINAL: FinalSettings = {
  count: 3, frames: {}, matte: { enabled: false, near: null, far: null, color: '' },
}
