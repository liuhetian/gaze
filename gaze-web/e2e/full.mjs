// 端到端：无头 Chromium 走完五步。用法：node e2e/full.mjs [地址] [素材目录]
// 素材目录里要有 image.png（平视图）、video1.mp4（环转）、video2.mp4（回正）。
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const base = process.argv[2] ?? 'http://127.0.0.1:8790/'
const assets = process.argv[3] ?? new URL('../../tests/test3/', import.meta.url).pathname
const shots = new URL('./shots/', import.meta.url).pathname
mkdirSync(shots, { recursive: true })
const started = Date.now()
const log = message => console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${message}`)

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true })
const errors = []
page.on('pageerror', error => errors.push(String(error)))
page.on('response', response => { if (response.status() >= 400) errors.push(response.status() + ' ' + response.url()) })
// Python 运行时只该在进入选帧以后下载：记下第一次请求 pyodide/ 时所在的步骤
let step = '主页'
let pyodideAt = null
page.on('request', request => { if (pyodideAt === null && request.url().includes('/pyodide/')) pyodideAt = step })
page.on('console', message => { if (['error', 'info', 'warning'].includes(message.type())) errors.push(message.type() + ': ' + message.text() + ' @' + (message.location()?.url ?? '').slice(0, 50)) })

async function upload(labelText, file) {
  const input = page.locator('label', { hasText: labelText }).locator('input[type=file]').first()
  await input.setInputFiles(join(assets, file))
}

async function atlasReady(timeout) {
  const frame = page.frameLocator('iframe')
  await frame.locator('.stage[data-ready="true"]').first().waitFor({ timeout })
  return frame.locator('.stage').first().getAttribute('data-renderer')
}

try {
  await page.goto(base)
  await page.getByRole('button', { name: '进入工作台' }).click()
  step = '工作台'
  log('主页打开，进入工作台')
  await page.getByPlaceholder('新项目名称').fill('e2e 测试')
  await page.getByRole('button', { name: '新建项目' }).click()
  await page.getByText('① 角色原图').waitFor()
  step = '平视图'

  // 第一步：直接上传平视图
  await upload('直接上传成品', 'image.png')
  await page.getByText('底色均匀').or(page.getByText('底色不均匀')).waitFor()
  log('平视图上传：' + await page.getByText(/五处取样最大差/).textContent())
  await page.getByRole('button', { name: /平视图确认/ }).click()

  // 第二步：环转视频
  await page.getByText('生成环转视频').waitFor()
  step = '环转视频'
  const extractStart = Date.now()
  await upload('上传视频', 'video1.mp4')
  await page.getByText(/帧，.*fps/).waitFor({ timeout: 180_000 })
  log(`抽帧完成（${((Date.now() - extractStart) / 1000).toFixed(1)} 秒）：` + (await page.getByText(/帧，.*fps/).textContent()).split('\n')[0])
  await page.getByRole('button', { name: /下一步：选帧找圆/ }).click()
  step = '选帧'
  log('首次下载 Python 运行时所在步骤：' + (pyodideAt ?? '还没下载'))
  if (process.env.STRICT_LAZY !== '0') assert(pyodideAt === null || pyodideAt === '选帧', `进入选帧之前就下载了 Python 运行时（${pyodideAt}）`)

  // 第三步：选帧（用预填值），试一下键盘和拖动
  await page.getByText('选帧完整').or(page.locator('text=/还没选|不全|递增/')).first().waitFor({ timeout: 60_000 })
  await page.screenshot({ path: shots + '3-picker.png' })
  const complete = await page.getByText('选帧完整').count()
  assert(complete, '预填的选帧不完整：' + await page.locator('[data-tone=warn]').allTextContents())
  await page.keyboard.press('ArrowRight')
  await page.getByRole('button', { name: '找圆', exact: true }).click()
  await page.screenshot({ path: shots + '3-circle.png' })
  await page.getByRole('button', { name: '选帧', exact: true }).click()
  const packStart = Date.now()
  await page.getByRole('button', { name: /打包并预览/ }).click()

  // 第四步：环转预览
  const renderer = await atlasReady(300_000)
  log(`外圈打包 + 待机：${((Date.now() - packStart) / 1000).toFixed(1)} 秒，渲染器 ${renderer}`)
  await page.screenshot({ path: shots + '4-preview.png' })
  const idleWarn = await page.getByText('待机没接上').count()
  log(idleWarn ? '待机没接上：' + await page.getByText('待机没接上').textContent() : '待机已接入')

  // 在工作台里点一下画面标加密，确认反馈能传回宿主
  const stage = page.frameLocator('iframe').locator('.stage').first()
  const tabs = page.frameLocator('iframe').getByRole('tab', { name: /环转/ })
  if (await tabs.count()) await tabs.first().click()
  const box = await stage.boundingBox()
  await stage.click({ position: { x: box.width * 0.92, y: box.height * 0.3 } })
  await page.getByText(/^加密：\d/).waitFor({ timeout: 10_000 })
  log('加密标记已传回：' + await page.getByText(/^加密：/).textContent())
  const densifyStart = Date.now()
  await page.getByRole('button', { name: '应用并重新打包' }).click()
  await page.getByText(/插入原片第 \d+ 帧/).waitFor({ timeout: 300_000 })
  await atlasReady(120_000)
  log(`加密重打包：${((Date.now() - densifyStart) / 1000).toFixed(1)} 秒，${await page.getByText(/插入原片第/).textContent()}`)
  await page.getByRole('button', { name: /确认，做回正/ }).click()

  // 第五步：九宫格 + 回正视频
  await page.getByRole('button', { name: '生成九宫格' }).click()
  await page.getByRole('button', { name: '重新生成' }).waitFor({ timeout: 120_000 })
  log('九宫格生成')
  await upload('上传视频', 'video2.mp4')
  await page.getByRole('button', { name: /下一步：最终图集/ }).waitFor({ timeout: 180_000 })
  log('回正视频抽帧完成')
  await page.getByRole('button', { name: /下一步：最终图集/ }).click()

  // 第六步：最终图集
  const finalStart = Date.now()
  await page.getByRole('button', { name: '构建最终图集' }).click()
  await page.getByRole('button', { name: '下载最终图集' }).waitFor({ timeout: 300_000 })
  await atlasReady(120_000)
  log(`最终图集：${((Date.now() - finalStart) / 1000).toFixed(1)} 秒`)
  const used = await page.locator('text=/：\\d+ \\/ \\d+/').allTextContents()
  log('回正帧：' + used.join('；'))
  assert.equal(used.length, 8, '应有 8 个方向的回正帧')
  await page.screenshot({ path: shots + '6-final.png' })

  const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载最终图集' }).click()])
  const zipPath = shots + 'gaze-atlas.zip'
  await zip.saveAs(zipPath)
  log('最终图集已下载：' + zipPath)

  const [pack] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.getByRole('button', { name: '导出项目包' }).click()])
  await pack.saveAs(shots + 'project.zip')
  log('项目包已导出')

  // 导入项目包，打开后最终图集照常可用
  await page.goto(base + '#/workbench')
  await page.locator('label', { hasText: '导入项目包' }).locator('input[type=file]').setInputFiles(shots + 'project.zip')
  await page.getByText('e2e 测试（导入）').click()
  await page.getByRole('button', { name: /最终图集/ }).first().click()
  await atlasReady(120_000)
  log('导入的项目包能打开最终图集')

  // 导出的 zip 解压后放到普通静态服务器上单独打开
  const { execFileSync, spawn } = await import('node:child_process')
  execFileSync('rm', ['-rf', shots + 'unzipped'])
  execFileSync('unzip', ['-q', zipPath, '-d', shots + 'unzipped'])
  const server = spawn('python3', ['-m', 'http.server', '8798', '--bind', '127.0.0.1', '--directory', shots + 'unzipped/gaze-atlas'], { stdio: 'ignore' })
  await new Promise(resolve => setTimeout(resolve, 800))
  const standalone = await browser.newPage()
  await standalone.goto('http://127.0.0.1:8798/index.html')
  await standalone.locator('.stage[data-ready="true"]').first().waitFor({ timeout: 60_000 })
  log('解压后的图集单独部署可用，渲染器 ' + await standalone.locator('.stage').first().getAttribute('data-renderer'))
  server.kill()

  const ignorable = error => /favicon|Failed to load resource.*404/.test(error)
  const real = errors.filter(error => !ignorable(error))
  if (real.length) console.log('页面报错：\n' + real.join('\n'))
  await browser.close()
  log(real.length ? '完成（有报错）' : '完成，没有页面报错')

} catch (error) {
  console.log('失败：' + String(error?.message ?? error).split('\n')[0])
  await page.screenshot({ path: shots + 'failure.png' }).catch(() => {})
  for (const frame of page.frames().slice(1)) {
    const info = await frame.evaluate(async () => {
      const files = window.__GAZE_FILES__ || {}
      const result = { url: location.href.slice(0, 60), base: document.baseURI.slice(0, 60), files: Object.keys(files).length, decode: {} }
      for (const [path, url] of Object.entries(files)) {
        if (!/\.(webp|png)$/.test(path)) continue
        const image = new Image(); image.src = url
        try { await image.decode(); result.decode[path] = image.width } catch (e) { result.decode[path] = String(e) }
        const blob = await (await fetch(url)).blob(); result.decode[path] += ` ${blob.type} ${blob.size}`
      }
      return result
    }).catch(error => String(error))
    console.log('iframe:', JSON.stringify(info, null, 1))
  }
  if (errors.length) console.log('页面报错：\n' + errors.join('\n'))
  await browser.close()
  process.exit(1)
}
