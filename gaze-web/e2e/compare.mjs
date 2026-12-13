// 对比 TS 实现（src/media/）和原来的 Python 脚本，确认改写后输出一致。
// 抽帧和 Pyodide 里的 studio_frames.py 比（打包时用的就是 Pyodide 里的 cv2，帧号必须一致）；
// 平视图合成、构图参考图、九宫格和 skill 里的原脚本比（本机 Python）。
// 用法：pnpm dev --port 8791 &   然后 node e2e/compare.mjs [开发服务器地址] [tests 目录] [透明底半身像]
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const base = process.argv[2] ?? 'http://127.0.0.1:8791/'
const tests = process.argv[3] ?? new URL('../../tests/', import.meta.url).pathname
const bust = process.argv[4] ?? '/tmp/gaze-compare/bust.png'
const skill = new URL('../../video-gaze-follow/scripts/', import.meta.url).pathname
const python = process.env.PYTHON ?? '/home/lht/anaconda3/bin/python'
const work = '/tmp/gaze-compare/out'
rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })

const started = Date.now()
const log = message => console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${message}`)
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message); return ok ? '✓' : '✗' }

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined })
const page = await browser.newPage()
page.on('pageerror', error => failures.push('页面报错：' + error))
await page.route('**/__fixture/**', route => route.fulfill({ path: decodeURIComponent(route.request().url().split('/__fixture/')[1]) }))
await page.goto(base + '#/workbench')

// ---------- 抽帧 ----------

const VIDEOS = [
  { name: 'test3 环转', video: 'test3/video1.mp4', reference: 'test3/image.png', orbit: true },
  { name: 'test3 回正', video: 'test3/video2.mp4', orbit: false },
  { name: 'test1 环转（4 像素边条，ECC 判断去法）', video: 'test1/video.mp4', reference: 'test1/image.png', orbit: true },
  // 带 B 帧时 OpenCV 的帧序和真实显示顺序有出入，TS 版应主动交给 Python
  { name: 'test1 video3（有 B 帧，应改用 Python）', video: 'test1/video3.mp4', orbit: true, fallback: true },
]

for (const item of VIDEOS) {
  const result = await page.evaluate(async ({ video, reference, orbit }) => {
    const blob = async path => (await fetch('/__fixture/' + encodeURIComponent(path))).blob()
    const { extractJob } = await import('/src/media/extract.ts')
    const { runScript } = await import('/src/engine/client.ts')
    const file = await blob(video)
    const ref = reference ? await blob(reference) : undefined
    const lines = []
    let t = performance.now()
    let ts
    try {
      ts = await extractJob({ file, clean: orbit, analyze: orbit, reference: ref, height: 720 }).run(line => lines.push(line))
    } catch (error) {
      if (error.name === 'UnsupportedVideo') return { unsupported: error.message }
      throw error
    }
    const tsMs = performance.now() - t

    const files = { 'video.mp4': file }
    const argv = ['video.mp4', 'out']
    if (orbit) argv.push('--clean', '--analyze')
    if (ref) { files['front.png'] = ref; argv.push('--reference', 'front.png') }
    t = performance.now()
    const py = await runScript({ label: '对比', script: 'studio_frames.py', argv, files, collect: ['out'] })
    const pyMs = performance.now() - t
    const pyMeta = JSON.parse(await py.files['out/meta.json'].text())
    const pyFrames = Object.keys(py.files).filter(key => key.startsWith('out/frames/')).sort().map(key => py.files[key])

    // 两边的帧缩到 240 宽比平均差；同时和前后一帧比，确认没有错位
    const gray = async frame => {
      const bitmap = await createImageBitmap(frame, { resizeWidth: 240, resizeQuality: 'medium' })
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      const out = new Float32Array(data.length / 4)
      for (let i = 0; i < out.length; i++) out[i] = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3
      return out
    }
    const mad = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length }
    const tsGray = await Promise.all(ts.frames.map(gray))
    const pyGray = await Promise.all(pyFrames.map(gray))
    const same = [], misaligned = []
    const n = Math.min(tsGray.length, pyGray.length)
    for (let i = 0; i < n; i++) {
      const d = mad(tsGray[i], pyGray[i])
      same.push(d)
      const neighbors = [i - 1, i + 1].filter(j => j >= 0 && j < n).map(j => mad(tsGray[i], pyGray[j]))
      // 两边色彩转换略有不同，同号帧本身就有一点差；只有相邻帧明显更像时才算错位
      if (neighbors.some(value => value < d - 0.3)) misaligned.push(i)
    }
    return { tsMs, pyMs, tsMeta: ts.meta, pyMeta, same, misaligned, lines }
  }, { video: join(tests, item.video), reference: item.reference && join(tests, item.reference), orbit: item.orbit })

  if (item.fallback || result.unsupported) {
    log(item.name)
    console.log(`  ${check(item.fallback && result.unsupported, `${item.name} 应改用 Python`)} ${result.unsupported ? '交给 Python：' + result.unsupported : 'TS 没有交给 Python'}`)
    continue
  }
  const { tsMeta: a, pyMeta: b } = result
  log(`${item.name}：TS ${(result.tsMs / 1000).toFixed(1)} 秒，Python ${(result.pyMs / 1000).toFixed(1)} 秒`)
  for (const line of result.lines) console.log('    ' + line)
  const timesEqual = a.times.length === b.times.length && a.times.every((t, i) => Math.abs(t - b.times[i]) < 1e-4)
  console.log(`  ${check(a.count === b.count, `${item.name} 帧数`)} 帧数 ${a.count} / ${b.count}`)
  console.log(`  ${check(timesEqual, `${item.name} 时间`)} 时间一致`)
  console.log(`  ${check(Math.abs(a.fps - b.fps) < 0.01, `${item.name} fps`)} fps ${a.fps} / ${b.fps}`)
  console.log(`  ${check(JSON.stringify(a.canvas) === JSON.stringify(b.canvas) && JSON.stringify(a.source_size) === JSON.stringify(b.source_size), `${item.name} 画布`)} 画布 ${a.canvas} / ${b.canvas}，原片 ${a.source_size} / ${b.source_size}`)
  console.log(`  ${check(JSON.stringify(a.bars) === JSON.stringify(b.bars), `${item.name} 边条`)} 边条 ${JSON.stringify(a.bars)} / ${JSON.stringify(b.bars)}`)
  const mean = result.same.reduce((s, v) => s + v, 0) / result.same.length
  const worst = Math.max(...result.same)
  console.log(`  ${check(mean < 3 && worst < 6, `${item.name} 画面差`)} 同号帧平均差 ${mean.toFixed(2)}，最大 ${worst.toFixed(2)}（0-255）`)
  console.log(`  ${check(!result.misaligned.length, `${item.name} 错位`)} 错位帧 ${result.misaligned.length ? result.misaligned.join(', ') : '无'}`)
  if (item.orbit) {
    const x = a.motion, y = b.motion
    const avg = v => v.reduce((s, t) => s + t, 0) / v.length
    const mx = avg(x), my = avg(y)
    let sxy = 0, sxx = 0, syy = 0
    for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2 }
    const r = sxy / Math.sqrt(sxx * syy)
    const ratio = mx / my
    console.log(`  ${check(r >= 0.99, `${item.name} 动作量`)} 动作量曲线相关系数 ${r.toFixed(4)}，均值比 ${ratio.toFixed(3)}`)
    const sa = a.suggestion, sb = b.suggestion
    const near = (p, q) => (p == null && q == null) || (p != null && q != null && Math.abs(p - q) <= 1)
    const fields = ['center', 'second_up', 'rest', 'blink']
    const mainOk = Object.keys({ ...sa.main, ...sb.main }).every(key => near(sa.main[key], sb.main[key]))
    const ok = fields.every(key => near(sa[key], sb[key])) && mainOk
    console.log(`  ${check(ok, `${item.name} 预填`)} 预填 ${JSON.stringify({ center: sa.center, second_up: sa.second_up, rest: sa.rest, blink: sa.blink, main: sa.main })}`)
    if (!ok) console.log(`      Python ${JSON.stringify({ center: sb.center, second_up: sb.second_up, rest: sb.rest, blink: sb.blink, main: sb.main })}`)
  }
}

// ---------- 平视图合成、构图参考图、九宫格 ----------

/** 在页面里解码两张 PNG，比尺寸和逐像素平均差。 */
const comparePNG = (tsBase64, pyPath) => page.evaluate(async ({ tsBase64, pyPath }) => {
  const decode = async blob => {
    const bitmap = await createImageBitmap(blob)
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    return ctx.getImageData(0, 0, canvas.width, canvas.height)
  }
  const ts = await decode(await (await fetch(tsBase64)).blob())
  const py = await decode(await (await fetch('/__fixture/' + encodeURIComponent(pyPath))).blob())
  if (ts.width !== py.width || ts.height !== py.height) return { size: [[ts.width, ts.height], [py.width, py.height]], mean: Infinity }
  let sum = 0
  for (let i = 0; i < ts.data.length; i += 4) sum += (Math.abs(ts.data[i] - py.data[i]) + Math.abs(ts.data[i + 1] - py.data[i + 1]) + Math.abs(ts.data[i + 2] - py.data[i + 2])) / 3
  return { size: [[ts.width, ts.height], [py.width, py.height]], mean: sum / (ts.width * ts.height) }
}, { tsBase64, pyPath })

const toDataURL = `async blob => new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob) })`

const COMPOSE = [
  { ratio: '4:3', background: '#cbcee2', top: 0.13, width: 0.6, shiftX: 0 },
  { ratio: '9:16', background: '#d0c8b8', top: 0.2, width: 0.9, shiftX: 0.05 },
]
for (const options of COMPOSE) {
  const out = join(work, `compose-${options.ratio.replace(':', 'x')}.png`)
  const stdout = execFileSync(python, [join(skill, 'compose_bust.py'), bust, '-o', out, '--ratio', options.ratio, '--background', options.background,
    '--top', String(options.top), '--width', String(options.width), '--shift-x', String(options.shiftX)], { encoding: 'utf8' })
  const pyReport = stdout.trim().split('\n').slice(1)
  const ts = await page.evaluate(async ({ bust, options, toDataURL }) => {
    const { composeBust } = await import('/src/media/compose.ts')
    const source = await (await fetch('/__fixture/' + encodeURIComponent(bust))).blob()
    const result = await composeBust(source, options)
    return { report: result.report, url: await (0, eval)(toDataURL)(result.png) }
  }, { bust, options, toDataURL })
  const diff = await comparePNG(ts.url, out)
  log(`平视图合成 ${options.ratio}`)
  console.log(`  ${check(JSON.stringify(ts.report) === JSON.stringify(pyReport), `合成 ${options.ratio} 报告`)} 报告 ${ts.report.join(' / ')}`)
  if (JSON.stringify(ts.report) !== JSON.stringify(pyReport)) console.log(`      Python ${pyReport.join(' / ')}`)
  console.log(`  ${check(diff.mean < 2, `合成 ${options.ratio} 画面`)} 尺寸 ${diff.size[0]} / ${diff.size[1]}，平均差 ${diff.mean.toFixed(2)}`)
}

for (const [ratio, background] of [['4:3', '#cbcee2'], ['9:16', '#e0d8c8']]) {
  const dir = join(work, `framing-${ratio.replace(':', 'x')}`)
  execFileSync(python, [join(skill, 'make_framing.py'), '--ratio', ratio, '--background', background, '-o', dir])
  const pyPath = join(dir, readdirSync(dir).find(name => name.endsWith('.png')))
  const ts = await page.evaluate(async ({ ratio, background, toDataURL }) => {
    const { makeFraming } = await import('/src/media/framing.ts')
    return (0, eval)(toDataURL)((await makeFraming(ratio, background)).png)
  }, { ratio, background, toDataURL })
  const diff = await comparePNG(ts, pyPath)
  log(`构图参考图 ${ratio}`)
  console.log(`  ${check(diff.mean < 2, `构图 ${ratio}`)} 尺寸 ${diff.size[0]} / ${diff.size[1]}，平均差 ${diff.mean.toFixed(2)}`)
}

for (const atlas of ['test3/atlas-final', 'test1/atlas']) {
  const poses = join(tests, atlas, 'poses')
  const dir = join(work, 'boards-' + atlas.replace('/', '-'))
  execFileSync(python, [join(skill, 'make_boards.py'), poses, dir])
  const ts = await page.evaluate(async ({ poses, toDataURL }) => {
    const { makeBoards, COMPASS } = await import('/src/media/boards.ts')
    const files = {}
    for (const name of COMPASS) files[name] = await (await fetch('/__fixture/' + encodeURIComponent(`${poses}/${name}.png`))).blob()
    const result = await makeBoards(files)
    const url = (0, eval)(toDataURL)
    return { first: await url(result.first), last: await url(result.last) }
  }, { poses, toDataURL })
  log(`九宫格 ${atlas}`)
  for (const [key, name] of [['first', '回正首图'], ['last', '回正尾图']]) {
    const diff = await comparePNG(ts[key], join(dir, `${name}.png`))
    console.log(`  ${check(diff.mean < 3, `九宫格 ${atlas} ${name}`)} ${name} 尺寸 ${diff.size[0]} / ${diff.size[1]}，平均差 ${diff.mean.toFixed(2)}`)
  }
}

await browser.close()
if (failures.length) {
  console.log('\n不一致：\n' + failures.map(item => '  ' + item).join('\n'))
  process.exit(1)
}
log('全部一致')
