/**
 * dsh-opencode-go-usage 冒烟测试 — 在 web profile 目录下运行：
 *   node ocg-smoke.mjs
 * 覆盖：模块形状 / key 解析（真实 auth.json）/ 真实 API 调用 / legacy 格式
 * 兼容 / apply() 注册 / 工具执行与渲染 / 错误渲染。
 */
import {
  name, inject, Config, OPENCODE_GUIDANCE, apply,
  resolveApiKey, fetchUsage, normalizeUsage, USAGE_API, SETTINGS_API, makeUsageRoute, makeSettingsRoute,
} from '@dsh-ltctfer/dsh-opencode-go-usage'

let failures = 0
function check(label, cond, extra = '') {
  const ok = Boolean(cond)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  (' + extra + ')' : ''}`)
  if (!ok) failures++
}

// 1. 模块形状
check('name = opencode-go-usage', name === 'opencode-go-usage', name)
check('inject has tools', inject.includes('tools'))
check('inject has systemPrompt', inject.includes('systemPrompt'))
check('Config is a schemastery schema', typeof Config === 'function' && typeof Config.meta === 'object')
check('OPENCODE_GUIDANCE mentions opencode_usage', OPENCODE_GUIDANCE.includes('opencode_usage'))
console.log('guidance:', OPENCODE_GUIDANCE.slice(0, 60) + '…\n')

// 2. key 解析（真实 auth.json）
const resolved = await resolveApiKey({})
check('resolveApiKey found a key', resolved !== null, resolved?.source ?? 'none')
check('key source mentions auth file', resolved?.source?.includes('opencode auth file'), resolved?.source)
check('key looks like sk-…', resolved?.key?.startsWith('sk-'), resolved?.key?.slice(0, 5) + '…')

// 3. 真实 API 调用
const usage = await fetchUsage({})
check('fetchUsage success', usage !== null)
check('source propagated', usage.source === resolved.source, usage.source)
for (const w of ['rolling', 'weekly', 'monthly']) {
  const win = usage[w]
  check(`${w}.status`, typeof win?.status === 'string')
  check(`${w}.percent is number`, typeof win?.percent === 'number', `percent=${win?.percent}`)
  check(`${w}.resetsAt is ISO string`, typeof win?.resetsAt === 'string' && win.resetsAt.endsWith('Z'), win?.resetsAt)
  check(`${w}.resetsInSec is number`, typeof win?.resetsInSec === 'number', `resetsInSec=${win?.resetsInSec}`)
}

// 4. legacy 格式兼容
const legacy = normalizeUsage({ usage: { rolling: { usagePercent: 12.5, resetInSec: 7200, status: 'ok' } } })
check('legacy usagePercent parsed', legacy.rolling.percent === 12.5)
check('legacy resetInSec parsed', legacy.rolling.resetsInSec === 7200)
const legacyDollars = normalizeUsage({ usage: { monthly: { usageDollars: 15, limitDollars: 60 } } })
check('dollar fields pass through', legacyDollars.monthly.usageDollars === 15 && legacyDollars.monthly.limitDollars === 60)

// 5. apply() 注册（fake ctx）
const registeredTools = []
const registeredSections = []
const registeredRoutes = []
const fakeCtx = {
  fiber: { state: 0 },
  inject(_services, cb) {
    const fakeSctx = {
      settings: {
        register: (_ns, _schema, opts) => ({ get: () => ({ ...(opts.base ?? {}) }), watch: () => {} }),
      },
      effect: (fn) => { const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
    }
    cb(fakeSctx)
  },
  effect: (fn) => { const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
  tools: { register: (tool) => { registeredTools.push(tool); return () => {} } },
  systemPrompt: { section: (s) => { registeredSections.push(s); return () => {} } },
  webServer: { register: (route) => { registeredRoutes.push(route); return () => {} } },
}
apply(fakeCtx, {})
check('tool registered: opencode_usage', registeredTools.some(t => t.name === 'opencode_usage'))
check('prompt section registered', registeredSections.some(s => s.name === 'plugin:dsh-opencode-go-usage'))
check('prompt section order', registeredSections[0]?.order === 160, String(registeredSections[0]?.order))
check('usage route registered', registeredRoutes.some(r => r.kind === 'exact' && r.path === '/api/dsh-opencode-go-usage/usage'))
check('settings route registered', registeredRoutes.some(r => r.kind === 'exact' && r.path === '/api/dsh-opencode-go-usage/settings'))
check('USAGE_API constant matches route', USAGE_API === '/api/dsh-opencode-go-usage/usage')
check('SETTINGS_API constant matches route', SETTINGS_API === '/api/dsh-opencode-go-usage/settings')

// 6. 工具执行（走 defineTool 包装，含参数校验）
const tool = registeredTools.find(t => t.name === 'opencode_usage')
const result = await tool.execute({})
check('execute success', result.success === true)
check('execute has weekly percent', typeof result.weekly?.percent === 'number', `weekly=${result.weekly?.percent}%`)
check('execute has fetchedAt', typeof result.fetchedAt === 'string')
const rendered = tool.output.render({}, result).map(b => b.text).join('\n')
check('render contains table header', rendered.includes('window') && rendered.includes('weekly'))
check('render contains percent', rendered.includes('%'))
console.log('\n--- rendered success ---\n' + rendered)

// 7. 错误渲染
const renderedError = tool.output.render({}, { success: false, error: 'boom' }).map(b => b.text).join('\n')
check('error render mentions failure', renderedError.includes('failed') && renderedError.includes('boom'))
console.log('\n--- rendered error ---\n' + renderedError)

// 8. 禁用配置：enabled=false 时不注册工具/宣告/usage 路由，但设置路由仍注册
//    （设置卡片需要一直能打开，包括用来重新启用插件）
registeredTools.length = 0
registeredSections.length = 0
registeredRoutes.length = 0
apply(fakeCtx, { enabled: false })
check('enabled=false registers no tool', registeredTools.length === 0)
check('enabled=false registers no section', registeredSections.length === 0)
check('enabled=false registers no usage route', registeredRoutes.some(r => r.path === '/api/dsh-opencode-go-usage/usage') === false)
check('enabled=false still registers settings route', registeredRoutes.some(r => r.path === '/api/dsh-opencode-go-usage/settings'))

// 9. 路由处理器（真实数据 + 回环围栏）
const route = makeUsageRoute(() => ({}))
const responses = []
const fakeRes = {
  writeHead(status, headers) { this.status = status; this.headers = headers },
  end(payload) { this.payload = payload },
}
const loopbackReq = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:3080' }, method: 'GET' }
await route.handler(loopbackReq, fakeRes)
const body = JSON.parse(fakeRes.payload)
check('route responds 200', fakeRes.status === 200, String(fakeRes.status))
check('route success flag', body.success === true)
check('route has weekly percent', typeof body.weekly?.percent === 'number', `weekly=${body.weekly?.percent}%`)
check('route has fetchedAt', typeof body.fetchedAt === 'string')
const forbiddenRes = { writeHead(status, headers) { this.status = status }, end(payload) { this.payload = payload } }
const foreignReq = { socket: { remoteAddress: '10.0.0.5' }, headers: { host: '127.0.0.1:3080' }, method: 'GET' }
await route.handler(foreignReq, forbiddenRes)
check('route fences non-loopback (403)', forbiddenRes.status === 403, String(forbiddenRes.status))
check('route 403 carries error', JSON.parse(forbiddenRes.payload).success === false)

// 10. settings bridge 路由（describe / mutate / 围栏）
const mutateCalls = []
const settingsStub = {
  writable: true,
  documentPath: 'C:/settings.yaml',
  describe: ({ redactSecrets }) => [{ ns: 'dsh-opencode-go-usage', schema: { type: 'object' }, value: { apiKeyId: 'opencode-go', enabled: true }, base: undefined, user: undefined, revision: 3 }],
  mutate: async (_ns, ops, _expected) => { mutateCalls.push(ops) },
}
const bridgeCtx = { get: (key) => (key === 'settings' ? settingsStub : undefined) }
const settingsRoute = makeSettingsRoute(bridgeCtx, 'dsh-opencode-go-usage')
function bodyReq(payload, method = 'POST') {
  const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:3080' }, method }
  const listeners = {}
  req.on = (ev, fn) => { listeners[ev] = fn; return req }
  setImmediate(() => { listeners.data?.(Buffer.from(payload)); listeners.end?.() })
  return req
}
const describedRes = { writeHead(status, headers) { this.status = status }, end(payload) { this.payload = payload } }
await settingsRoute.handler({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:3080' }, method: 'GET' }, describedRes)
const described = JSON.parse(describedRes.payload)
check('settings route GET 200', describedRes.status === 200, String(describedRes.status))
check('settings route describes namespace', described.success === true && described.value.ns === 'dsh-opencode-go-usage')
check('settings route view has apiKeyId', described.value.value.apiKeyId === 'opencode-go')
check('settings route carries revision', described.value.revision === 3)
const mutatedRes = { writeHead(status, headers) { this.status = status }, end(payload) { this.payload = payload } }
await settingsRoute.handler(bodyReq(JSON.stringify({ ops: [{ op: 'set', path: ['proxy'], value: 'http://127.0.0.1:7890' }], expectedRevision: 3 })), mutatedRes)
const mutated = JSON.parse(mutatedRes.payload)
check('settings route POST 200', mutatedRes.status === 200, String(mutatedRes.status))
check('settings route POST ok', mutated.success === true)
check('settings route forwards ops to settings.mutate', mutateCalls.length === 1 && mutateCalls[0][0].path[0] === 'proxy', JSON.stringify(mutateCalls))
const bridgeForbidden = { writeHead(status, headers) { this.status = status }, end(payload) { this.payload = payload } }
await settingsRoute.handler({ socket: { remoteAddress: '10.0.0.5' }, headers: { host: '127.0.0.1:3080' }, method: 'GET' }, bridgeForbidden)
check('settings route fences non-loopback (403)', bridgeForbidden.status === 403, String(bridgeForbidden.status))

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURES'}`)
process.exit(failures === 0 ? 0 : 1)
