// 把 Pyodide 内核和用到的轮子放进 public/pyodide，站点自托管，不依赖外网 CDN。
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'node_modules', 'pyodide')
const target = join(root, 'public', 'pyodide')
const PACKAGES = ['numpy', 'opencv-python', 'pillow']
mkdirSync(target, { recursive: true })

const version = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')).version
for (const name of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
  copyFileSync(join(source, name), join(target, name))
}

const lock = JSON.parse(readFileSync(join(source, 'pyodide-lock.json'), 'utf8'))
const wanted = new Set()
const visit = name => {
  const key = name.toLowerCase()
  if (wanted.has(key)) return
  if (!lock.packages[key]) throw new Error(`pyodide-lock 里没有 ${key}`)
  wanted.add(key)
  lock.packages[key].depends.forEach(visit)
}
PACKAGES.forEach(visit)

for (const key of wanted) {
  const { file_name: file, sha256 } = lock.packages[key]
  const path = join(target, file)
  const valid = () => existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') === sha256
  if (valid()) continue
  const cached = [join(source, file), process.env.PYODIDE_CACHE && join(process.env.PYODIDE_CACHE, file)].find(p => p && existsSync(p))
  if (cached) copyFileSync(cached, path)
  else {
    const url = `https://cdn.jsdelivr.net/pyodide/v${version}/full/${file}`
    console.log('下载', url)
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${url}: ${response.status}`)
    writeFileSync(path, Buffer.from(await response.arrayBuffer()))
  }
  if (!valid()) throw new Error(`${file} 校验失败`)
}
writeFileSync(join(target, 'packages.json'), JSON.stringify([...wanted]))
console.log(`Pyodide ${version} 就绪：${[...wanted].join(', ')}`)
