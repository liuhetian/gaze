// 拖放上传：模拟从文件夹把文件拖进页面。用法：node e2e/drop.mjs [地址] [素材目录]
// 覆盖：拖到大区域、拖到按钮、拖错类型、拖进来没有文件、处理中再拖、拖到上传区域以外。
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'

const base = process.argv[2] ?? 'http://127.0.0.1:8790/'
const assets = process.argv[3] ?? new URL('../../tests/test3/', import.meta.url).pathname
const started = Date.now()
const log = message => console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${message}`)

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const errors = []
page.on('pageerror', error => errors.push(String(error)))
// 素材通过一个假地址交给页面，在页面里装进 DataTransfer
await page.route('**/__fixture/*', route => route.fulfill({ path: join(assets, route.request().url().split('/').pop()) }))

/** 造一次拖放的数据：files 为素材文件名列表，为空时只带一段文字（像从聊天软件里拖链接）。 */
const transfer = files => page.evaluateHandle(async names => {
  const data = new DataTransfer()
  if (!names.length) data.setData('text/uri-list', 'https://example.com/video.mp4')
  for (const name of names) {
    const blob = await (await fetch(`/__fixture/${name}`)).blob()
    data.items.add(new File([blob], name, { type: name.endsWith('.mp4') ? 'video/mp4' : 'image/png' }))
  }
  return data
}, files)

/** 依次派发 dragenter → dragover → drop，返回拖着时区域里显示的提示。 */
async function drop(target, files) {
  const dataTransfer = await transfer(files)
  await target.dispatchEvent('dragenter', { dataTransfer })
  await target.dispatchEvent('dragover', { dataTransfer })
  const hint = await target.locator('.pointer-events-none.absolute').textContent().catch(() => null)
  await target.dispatchEvent('drop', { dataTransfer })
  return hint
}

const toast = () => page.getByRole('alert').textContent({ timeout: 5000 })

try {
  await page.goto(base + '#/workbench')
  await page.getByPlaceholder('新项目名称').fill('拖放测试')
  await page.getByRole('button', { name: '新建项目' }).click()
  await page.getByText('① 角色原图').waitFor()

  // 平视图页：图片拖到「角色原图」整块区域
  const sourceZone = page.locator('.drop-zone', { hasText: '上传角色参考图' })
  log('拖着原图时提示：' + await drop(sourceZone, ['image.png']))
  await sourceZone.locator('img').waitFor()
  log('原图拖入成功')

  // 平视图成品拖到右侧大图上
  await drop(page.locator('.drop-zone', { hasText: '还没有平视图' }), ['image.png'])
  await page.getByText('底色均匀').or(page.getByText('底色不均匀')).waitFor()
  log('平视图成品拖入成功')
  await page.getByRole('button', { name: /平视图确认/ }).click()

  // 环转视频页
  await page.getByText('生成环转视频').waitFor()
  const videoZone = page.locator('.drop-zone', { hasText: '把环转视频拖到这里' })

  await drop(videoZone, ['image.png'])
  log('拖错类型，提示：' + await toast())

  await drop(videoZone, [])
  log('拖进来没有文件，提示：' + await toast())

  // 拖到上传区域以外：浏览器不能把文件直接打开，光标为禁止，页面标出能放的位置
  const outside = await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File(['x'], 'a.mp4', { type: 'video/mp4' }))
    const event = new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true })
    document.querySelector('h1').dispatchEvent(event)
    return { prevented: event.defaultPrevented, effect: data.dropEffect, marked: document.documentElement.hasAttribute('data-dragging') }
  })
  assert.deepEqual(outside, { prevented: true, effect: 'none', marked: true })
  log('拖到区域以外：已拦截浏览器默认打开，光标禁止，能放的区域已标出')

  log('拖着视频时提示：' + await drop(videoZone, ['video1.mp4']))
  await page.getByText(/正在抽帧/).waitFor()
  // 处理中再拖一个：不接收，并说明原因
  await drop(page.locator('.drop-zone', { hasText: '把环转视频拖到这里' }).or(page.locator('.drop-zone:has(video)')), ['video1.mp4'])
  log('处理中再拖，提示：' + await toast())
  await page.getByText(/帧，.*fps/).waitFor({ timeout: 180_000 })
  log('视频拖入并抽帧完成：' + (await page.getByText(/帧，.*fps/).textContent()).split('\n')[0])

  // 已有视频时拖到按钮上更换
  await drop(page.locator('label', { hasText: '更换视频' }), ['video1.mp4'])
  await page.getByText(/正在抽帧/).waitFor()
  await page.getByText(/帧，.*fps/).waitFor({ timeout: 180_000 })
  log('拖到按钮上更换视频成功')

  assert.deepEqual(errors, [])
  log('完成，没有页面报错')
} catch (error) {
  await page.screenshot({ path: new URL('./shots/drop-fail.png', import.meta.url).pathname })
  console.error(errors)
  throw error
} finally {
  await browser.close()
}
