// 把构建好的 dist/ 部署到 EdgeOne Makers 项目 gaze（中国大陆加速），并绑定自定义域名和免费证书。
// 可以重复跑：项目、域名、解析、证书做过的会跳过，每次都传一份新的部署。
// 照 26.12/journal/scripts/{setup,deploy}.ts 改的；这里是纯静态站，没有边缘函数和项目环境变量。
// 用法：pnpm build && pnpm run deploy        部署别的构建目录：node scripts/deploy.ts <目录>
// 密钥和域名读仓库根的 .env：COS_SECRET_ID / COS_SECRET_KEY 是腾讯云主账号，GAZE_DOMAIN 是站点域名。
import { createHash, createHmac } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Makers } from '@edgeone/makers-sdk'

const PROJECT = 'gaze'
const root = path.join(import.meta.dirname, '..')
process.loadEnvFile(path.join(root, '..', '.env'))
const need = (name: string) => {
  const v = process.env[name]
  if (!v) throw new Error(`缺环境变量 ${name}（写在仓库根的 .env 里）`)
  return v
}
const credentials = { secretId: need('COS_SECRET_ID'), secretKey: need('COS_SECRET_KEY') }
const DOMAIN = need('GAZE_DOMAIN')
const dist = path.resolve(process.argv[2] ?? path.join(root, 'dist'))
if (!existsSync(path.join(dist, 'index.html'))) throw new Error(`${dist} 里没有 index.html，先 pnpm build`)

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
async function poll<T>(what: string, times: number, ms: number, fn: () => Promise<T | null | undefined | false>): Promise<T> {
  for (let i = 0; i < times; i++) {
    const v = await fn()
    if (v) return v
    await sleep(ms)
  }
  throw new Error(`${what}：等了 ${Math.round((times * ms) / 60000)} 分钟还没好，稍后重跑`)
}

// 腾讯云 API 3.0（TC3 签名），查 Makers 站点和加 DNSPod 解析用
async function tc3(service: string, version: string, action: string, body: unknown): Promise<any> {
  const host = `${service}.tencentcloudapi.com`
  const payload = JSON.stringify(body)
  const ts = Math.floor(Date.now() / 1000)
  const date = new Date(ts * 1000).toISOString().slice(0, 10)
  const sha = (s: string) => createHash('sha256').update(s).digest('hex')
  const hmac = (k: string | Buffer, s: string) => createHmac('sha256', k).update(s).digest()
  const canonical = ['POST', '/', '', `content-type:application/json\nhost:${host}\n`, 'content-type;host', sha(payload)].join('\n')
  const scope = `${date}/${service}/tc3_request`
  const sig = createHmac('sha256', hmac(hmac(hmac('TC3' + credentials.secretKey, date), service), 'tc3_request'))
    .update(['TC3-HMAC-SHA256', ts, scope, sha(canonical)].join('\n')).digest('hex')
  const res = await fetch(`https://${host}`, {
    method: 'POST',
    headers: {
      Authorization: `TC3-HMAC-SHA256 Credential=${credentials.secretId}/${scope}, SignedHeaders=content-type;host, Signature=${sig}`,
      'Content-Type': 'application/json', Host: host, 'X-TC-Action': action, 'X-TC-Version': version, 'X-TC-Timestamp': String(ts),
    },
    body: payload,
  })
  return ((await res.json()) as { Response: any }).Response
}
const dnspod = (action: string, body: unknown) => tc3('dnspod', '2021-03-23', action, body)

async function upsertDns(zone: string, sub: string, type: string, value: string) {
  const list = await dnspod('DescribeRecordList', { Domain: zone, Subdomain: sub, RecordType: type })
  const old = (list.RecordList || []).find((r: any) => r.Name === sub && r.Type === type)
  if (old && old.Value.replace(/\.$/, '') === value.replace(/\.$/, '')) return console.log(`   DNS 已有 ${type} ${sub}.${zone}`)
  const body = { Domain: zone, SubDomain: sub, RecordType: type, RecordLine: '默认', Value: value, TTL: 600 }
  const r = old ? await dnspod('ModifyRecord', { ...body, RecordId: old.RecordId }) : await dnspod('CreateRecord', body)
  if (r.Error) throw new Error(`DNSPod ${type} ${sub}.${zone}：${r.Error.Code} ${r.Error.Message}`)
  console.log(`   DNS ${old ? '改' : '加'} ${type} ${sub}.${zone} → ${value}`)
}

// Makers 站点：开通 Makers 时自动建的那个 pages 站点
async function makersClient() {
  const r = await tc3('teo', '2022-09-01', 'DescribeZones', { Filters: [{ Name: 'zone-type', Values: ['pages'] }] })
  if (r.Error) throw new Error(`DescribeZones: ${r.Error.Code} ${r.Error.Message}`)
  if (r.Zones?.length !== 1) throw new Error(`Makers 站点有 ${r.Zones?.length ?? 0} 个，不是正好一个`)
  return new Makers({ credentials, zoneId: r.Zones[0].ZoneId as string, region: 'china' })
}
const makers = await makersClient()

// ---------- 1. 项目 ----------
let projectId = ''
for await (const p of makers.projects.listAll()) if (p.name === PROJECT) projectId = p.projectId
if (!projectId) {
  ;({ projectId } = await makers.projects.create({ name: PROJECT, area: 'mainland' }))
  console.log(`1. 新建项目 ${PROJECT}（${projectId}），加速区域：中国大陆`)
} else console.log(`1. 项目 ${PROJECT} 已在（${projectId}）`)

// ---------- 2. 部署：dist/ 加 edgeone.json，Makers 不再构建 ----------
const build = mkdtempSync(path.join(tmpdir(), 'gaze-deploy-'))
cpSync(dist, path.join(build, 'dist'), { recursive: true })
writeFileSync(path.join(build, 'package.json'), JSON.stringify({ name: PROJECT, private: true }))
writeFileSync(path.join(build, 'edgeone.json'), JSON.stringify({
  installCommand: '',
  buildCommand: '',
  outputDirectory: './dist',
  headers: [
    { source: '/*', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }] },
    // vite 产物文件名带哈希；Pyodide 文件名不带版本，每次回源校验，没变就是 304
    { source: '/assets/*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
    { source: '/pyodide/*', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
    // 主页开屏的示例图集很少变：缓存一天，过期后先用旧的、后台再校验，切角色不用每个文件都回源
    { source: '/showcase/*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
    // Makers 把 .mjs 当 application/octet-stream 发，浏览器拒绝按模块 import，Pyodide 就加载不了
    { source: '/pyodide/*.mjs', headers: [{ key: 'Content-Type', value: 'text/javascript; charset=utf-8' }] },
    { source: '/', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
    { source: '/index.html', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
  ],
}, null, 2))
const d = await makers.deployments.deploy({
  projectId,
  artifact: { directory: build },
  wait: true,
  onStatusChange: e => console.log('2. 部署状态：', e.deployment.status),
})
rmSync(build, { recursive: true, force: true })
if (d.status !== 'Success') {
  const { logUrl } = await makers.deployments.getLog({ projectId, deploymentId: d.deploymentId })
  throw new Error(`部署 ${d.status}，构建日志：${logUrl}`)
}
console.log(`   部署成功 ${d.deploymentId}`)

// ---------- 3. 自定义域名：归属校验 → CNAME → 免费证书 ----------
const row = async () => (await makers.domains.list({ projectId, domain: DOMAIN }))[0] as any
let dom = await row()
if (!dom) {
  await makers.domains.create({ projectId, domain: DOMAIN })
  dom = await poll('域名出现在项目里', 10, 3000, row)
  console.log(`3. 加自定义域名 ${DOMAIN}`)
} else console.log(`3. 域名 ${DOMAIN} 已在项目里（${dom.status}）`)

const zone: string = dom.mainDomain
const sub = DOMAIN === zone ? '@' : DOMAIN.slice(0, -(zone.length + 1))
const zoneInfo = await dnspod('DescribeDomain', { Domain: zone })
if (zoneInfo.Error) throw new Error(`DNSPod 查不到 ${zone}：${zoneInfo.Error.Code} ${zoneInfo.Error.Message}`)

const txt = dom.ownershipVerification?.dnsVerification
if (dom.status === 'init' && txt) {
  console.log('   归属校验')
  await upsertDns(zone, txt.subdomain, txt.recordType, txt.recordValue)
  await poll('归属校验', 20, 15000, async () => (await makers.domains.verifyOwnership({ domain: DOMAIN })).status === 'success')
}
const cname = await poll<string>('平台分配 CNAME', 30, 10000, async () => (await row())?.cname)
await upsertDns(zone, sub, 'CNAME', cname)
await poll('CNAME 生效', 20, 15000, async () =>
  ((await makers.domains.checkCname({ recordNames: [DOMAIN] })) as any).cnameStatus?.[0]?.status === 'active')
console.log('   CNAME 已生效')

const cert = async () => {
  const r = (await makers.domains.listHostCertificates({ filters: [{ name: 'host', values: [DOMAIN] }] })) as any
  const c = r.certificates?.[0]
  return { mode: c?.mode, ...(c?.hostCertInfo?.[0] || {}) } as { mode?: string; status?: string; expireTime?: string }
}
let c = await cert()
if (!(c.mode === 'eofreecert' && c.status === 'deployed')) {
  if (c.mode !== 'eofreecert') await makers.domains.modifyCertificate({ hosts: [DOMAIN], mode: 'eofreecert' })
  c = await poll('证书签发', 40, 15000, async () => { const x = await cert(); return x.status === 'deployed' ? x : null })
}
console.log(`   证书已部署，到期 ${c.expireTime}`)
console.log(`上线：https://${DOMAIN}（新部署生效要几十秒）`)
