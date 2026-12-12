// 把内存里的图集变成可以放进 iframe 的页面：每个文件一个 blob 地址，
// 由工作台模板里的 assetURL() 经 window.__GAZE_FILES__ 查到。页面和 blob 同源，notifyHost 照常工作。
import type { FileMap } from '../engine/protocol'

const TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', json: 'application/json' }

export interface AtlasPage { url: string; revoke: () => void }

export async function makeAtlasPage(files: FileMap, options: { view?: boolean } = {}): Promise<AtlasPage> {
  const urls: string[] = []
  const table: Record<string, string> = {}
  for (const [path, blob] of Object.entries(files)) {
    if (path === 'index.html') continue
    const type = TYPES[path.split('.').pop() ?? ''] ?? blob.type
    const url = URL.createObjectURL(type && blob.type !== type ? new Blob([blob], { type }) : blob)
    urls.push(url)
    table[path] = url
  }
  const template = files['index.html']
  if (!template) throw new Error('图集里没有 index.html')
  let html = await template.text()
  // blob 页面的 baseURI 是 blob: 地址，工作台里 new URL("./", document.baseURI) 会报错；借宿主页面的地址作基准，
  // 实际资源都经 __GAZE_FILES__ 查表，不会真的按这个基准去请求
  const base = `<base href="${new URL('./', document.baseURI).href}">`
  const inject = `${base}<script>window.__GAZE_FILES__ = ${JSON.stringify(table)}; window.__GAZE_VIEW__ = ${!!options.view};</script>`
  html = html.replace(/<head>/i, match => match + inject)
  // 封面图是写死在 HTML 里的相对路径
  html = html.replace(/src="(poses\/[^"]+)"/g, (match, path: string) => (table[path] ? `src="${table[path]}"` : match))
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  urls.push(url)
  return { url, revoke: () => urls.forEach(item => URL.revokeObjectURL(item)) }
}
