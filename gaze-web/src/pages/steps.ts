import { boardsFresh } from '../store/pipeline'
import type { Project } from '../store/types'

/** 五步流程（平视图到最终图集）的名字和完成条件，顶栏和项目列表共用。 */
export const STEP_META = [
  { key: 'front', title: '平视图', done: (p: Project) => !!p.files['front.png'] },
  { key: 'orbit', title: '环转视频', done: (p: Project) => !!p.orbitMeta },
  { key: 'pick', title: '选帧找圆', done: (p: Project) => !!p.plan },
  { key: 'preview', title: '环转预览', done: (p: Project) => !!p.builds.orbit },
  { key: 'return', title: '回正视频', done: (p: Project) => !!p.returnMeta && boardsFresh(p) },
  { key: 'final', title: '最终图集', done: (p: Project) => !!p.builds.final },
] as const

export type StepKey = typeof STEP_META[number]['key']
