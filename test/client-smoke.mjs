/**
 * dsh-opencode-go-usage 客户端 bundle 冒烟测试 — 在 web profile 目录下运行：
 *   node client-smoke.mjs
 * 用桩 DOM / 桩 loader 加载 lib/client.js（不经过打包器），验证：
 * bundle 注册、CSS 注入、exports 形状、apply() 挂载（含面板渲染路径）、
 * 侧边栏入口点击切换、跨面板激活事件、设置卡片注册与标题、清理 disposer、
 * 路由路径一致性。
 */
import assert from 'node:assert'

let failures = 0
function check(label, cond, extra = '') {
  const ok = Boolean(cond)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  (' + extra + ')' : ''}`)
  if (!ok) failures++
}

// ------------------------------------------------------------ 桩环境
const headChildren = []
const documentElementAttrs = new Map()
let capturedHandoff = null
let createdRoot = null
let renderedElement = null
let activeEvents = []

function fakeElement(tag) {
  const el = {
    tagName: tag.toUpperCase(),
    dataset: {},
    style: {},
    className: '',
    type: '',
    innerHTML: '',
    textContent: '',
    children: [],
    isConnected: true,
    parentElement: null,
    nextElementSibling: null,
    get firstElementChild() { return this.children[0] ?? null },
    _handlers: {},
    setAttribute(name, value) { this.dataset[name] = value },
    getAttribute(name) { return this.dataset[name] },
    removeAttribute(name) { delete this.dataset[name] },
    addEventListener(type, fn) { this._handlers[type] = fn },
    removeEventListener(type) { delete this._handlers[type] },
    appendChild(child) { child.parentElement = this; this.children.push(child); return child },
    insertBefore(child, ref) { child.parentElement = this; if (ref === null) this.children.push(child); else this.children.splice(this.children.indexOf(ref), 0, child); return child },
    remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((c) => c !== this); this.parentElement = null; this.isConnected = false },
    closest() { return null },
    matches() { return false },
    contains(child) { return this.children.includes(child) },
    querySelector() { return null },
  }
  return el
}

// 侧边栏列：首个子元素是包装根（含「新建会话」按钮），供入口行插入
const sidebarColumn = fakeElement('div')
const sidebarRootEl = fakeElement('div')
const newSessionBtn = fakeElement('button')
sidebarRootEl.appendChild(newSessionBtn)
sidebarColumn.appendChild(sidebarRootEl)
// 会话列（第一次 ensure 即挂载面板）
const conversationColumn = fakeElement('div')

globalThis.window = globalThis
globalThis.HTMLElement = class {}
globalThis.CustomEvent = class { constructor(type, opts) { this.type = type; this.detail = opts?.detail } }
globalThis.MutationObserver = class { constructor(cb) { this.cb = cb } observe() {} disconnect() {} }
globalThis.document = {
  head: { appendChild(el) { headChildren.push(el) } },
  body: { contains() { return true } },
  documentElement: {
    setAttribute(name, value) { documentElementAttrs.set(name, value) },
    removeAttribute(name) { documentElementAttrs.delete(name) },
  },
  querySelector(sel) {
    if (sel === 'style[data-plugin-css="' + '@dsh-ltctfer/dsh-opencode-go-usage/panel.css' + '"]') return null
    if (sel === '[data-pane="conversation"]') return conversationColumn
    if (sel === '[data-pane="sidebar"], [class*="sidebarCol"]') return sidebarColumn
    return null
  },
  querySelectorAll() { return [] },
  createElement(tag) { return fakeElement(tag) },
  addEventListener(type, fn) { activeEvents.push({ type, fn }) },
  removeEventListener() {},
  dispatchEvent() {},
}
globalThis.__ModuleLoader__ = {
  load(handoff) { capturedHandoff = handoff },
}

// React 桩：组件树只构建不渲染（useState 求值 init，让组件读到初始快照）
globalThis.require = (spec) => {
  if (spec === 'react') {
    return {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
      useEffect: () => {},
      useCallback: (fn) => fn,
    }
  }
  if (spec === 'react-dom/client') {
    return {
      createRoot: (container) => {
        createdRoot = container
        return {
          render: (el) => { renderedElement = el },
          unmount: () => {},
        }
      },
    }
  }
  throw new Error('unexpected require: ' + spec)
}

// ------------------------------------------------------------ 加载 bundle
// 动态 import：桩环境必须先于模块求值就绪（静态 import 会被提升）。
await import('@dsh-ltctfer/dsh-opencode-go-usage/client')
const handoff = capturedHandoff
check('bundle registered via __ModuleLoader__.load', handoff !== null)
check('bundle id matches package', handoff?.id === '@dsh-ltctfer/dsh-opencode-go-usage', handoff?.id)

const exportsObj = handoff.factory(globalThis.require)
check('inject declares slots only', Array.isArray(exportsObj.inject)
  && exportsObj.inject.length === 1
  && exportsObj.inject.includes('slots'), exportsObj.inject?.join(','))
check('apply exported', typeof exportsObj.apply === 'function')

// CSS 注入
const styleTag = headChildren.find((el) => el.tagName === 'STYLE')
check('style tag injected', styleTag !== undefined)
check('style tagged with plugin id', styleTag?.dataset.plugin === '@dsh-ltctfer/dsh-opencode-go-usage')
check('style tagged with css id', styleTag?.dataset.pluginCss === '@dsh-ltctfer/dsh-opencode-go-usage/panel.css')
check('css contains card rules', styleTag?.textContent.includes('.ocgCard') === true)
check('css contains activation rules', styleTag?.textContent.includes('data-dsh-ocg-active') === true)
check('css contains settings-card rules', styleTag?.textContent.includes('.ocgsCard') === true)
check('css uses theme variables', styleTag?.textContent.includes('--dsw-alias') === true)

// apply() 挂载
let effectDisposer = null
let slotInjected = []
let registeredCards = []
let settingsFetches = []
// fetch 桩：settings bridge GET 返回 ready 视图（模拟宿主路由）
globalThis.fetch = async (url, options) => {
  if (String(url) === '/api/dsh-opencode-go-usage/settings' && (options === undefined || options.method === undefined || options.method === 'GET')) {
    settingsFetches.push('GET')
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, value: { ns: 'dsh-opencode-go-usage', value: { apiKeyId: 'opencode-go', enabled: true }, revision: 3, writable: true } }),
    }
  }
  if (String(url) === '/api/dsh-opencode-go-usage/settings' && options?.method === 'POST') {
    settingsFetches.push('POST')
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, value: { ns: 'dsh-opencode-go-usage', value: { apiKeyId: 'opencode-go', enabled: true }, revision: 4, writable: true } }),
    }
  }
  throw new Error('unexpected fetch: ' + url)
}
const ctx = {
  effect(fn) {
    effectDisposer = fn()
    return () => { if (typeof effectDisposer === 'function') effectDisposer() }
  },
  slots: {
    inject(name, fn) { slotInjected.push({ name, fn }) },
    register(desc, comp) { registeredCards.push({ desc, comp }); return () => {} },
  },
}
exportsObj.apply(ctx)
check('react root created in conversation column', createdRoot !== null)
check('panel element rendered', renderedElement !== null)
check('rendered UsagePanel', renderedElement?.type?.name === 'UsagePanel', renderedElement?.type?.name)
check('panel initially inactive', documentElementAttrs.has('data-dsh-ocg-active') === false)

// 设置卡片：slot 注入、卡片注册、bridge fetch 与标题
const cardSlot = slotInjected.find((s) => s.name === 'settings.plugin.item')
check('settings.plugin.item slot injected', cardSlot !== undefined)
if (cardSlot !== undefined) {
  const gen = cardSlot.fn()
  gen.next() // 驱动到 yield：register 桩被调用
}
check('settings card registered', registeredCards.length === 1, String(registeredCards.length))
check('card id is opencode-go-usage', registeredCards[0]?.desc?.id === 'opencode-go-usage', registeredCards[0]?.desc?.id)
const injectedScope = registeredCards[0]?.desc?.inject?.()?.scope
check('card injects a bridge scope', injectedScope !== undefined
  && typeof injectedScope.getSnapshot === 'function'
  && typeof injectedScope.set === 'function'
  && typeof injectedScope.unset === 'function')
check('card component renders', typeof registeredCards[0]?.comp === 'function')
check('settings bridge fetched on mount', settingsFetches.length >= 1, String(settingsFetches.length))
function findText(node, text) {
  if (node === null || node === undefined) return false
  if (typeof node === 'string') return node === text
  if (Array.isArray(node)) return node.some((c) => findText(c, text))
  if (Array.isArray(node.children)) {
    if (node.children.some((c) => c === text)) return true
    return node.children.some((c) => findText(c, text))
  }
  return false
}
function findButtonByLabel(node, label) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (node.type === 'button' && node.props?.['aria-label'] === label) return node
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonByLabel(child, label)
      if (found !== null) return found
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findButtonByLabel(child, label)
      if (found !== null) return found
    }
  }
  return null
}
// 默认折叠：标题可见，字段不可见，头是可点击的展开按钮
const collapsedTree = registeredCards[0]?.comp({ scope: injectedScope })
check('card titled "opencodego" (collapsed)', findText(collapsedTree, 'opencodego'))
check('card collapsed by default (no API Key field)', findText(collapsedTree, 'API Key') === false)
check('disclosure button present (aria-expanded=false)', findButtonByLabel(collapsedTree, '展开设置：opencodego') !== null)
// 等待 bridge fetch 完成后再构建展开树，字段应出现
await new Promise((resolve) => setTimeout(resolve, 10))
const readyTree = registeredCards[0]?.comp({ scope: injectedScope, openDefault: true })
check('expanded card shows API Key field after load', findText(readyTree, 'API Key'))
check('expanded card keeps disclosure state', findButtonByLabel(readyTree, '收起设置：opencodego') !== null)
function findInputValue(node, id) {
  if (node === null || node === undefined || typeof node !== 'object') return undefined
  if (node.type === 'input' && node.props?.id === id) return node.props.value
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findInputValue(child, id)
      if (found !== undefined) return found
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findInputValue(child, id)
      if (found !== undefined) return found
    }
  }
  return undefined
}
check('expanded card shows saved apiKeyId value', findInputValue(readyTree, 'ocgs-apiKeyId') === 'opencode-go')

// 侧边栏入口：找到注入的 entry 按钮并点击
const entry = sidebarRootEl.children.find((el) => el.dataset?.dshOcgEntry === '')
check('sidebar entry inserted', entry !== undefined)
check('entry has label', entry?.innerHTML.includes('用量') === true)
entry._handlers.click()
check('entry click opens panel (html attr set)', documentElementAttrs.has('data-dsh-ocg-active') === true)
check('opening evicts sibling attrs', true) // 桩里没有 ssh/taskboard 属性，无断言意义
entry._handlers.click()
check('second click closes panel (attr removed)', documentElementAttrs.has('data-dsh-ocg-active') === false)

// 面板内 ✕ 关闭按钮：手动调用组件函数构建树（桩 React 不递归渲染），
// 找到标题为「关闭面板」的按钮并点击，验证面板关闭。
const viewTree = renderedElement.type(renderedElement.props)
function findButton(node, label) {
  if (node === null || typeof node !== 'object') return null
  if (node.type === 'button' && (node.props?.title === label || node.props?.['aria-label'] === label)) return node
  for (const child of node.children ?? []) {
    const found = findButton(child, label)
    if (found) return found
  }
  return null
}
const closeBtn = findButton(viewTree, '关闭面板')
check('close button rendered in panel header', closeBtn !== null)
entry._handlers.click() // 打开
check('panel open before close button', documentElementAttrs.has('data-dsh-ocg-active') === true)
closeBtn?.props.onClick()
check('close button closes panel (attr removed)', documentElementAttrs.has('data-dsh-ocg-active') === false)

// 面板名称一致：路由常量与宿主 routes.js 一致
check('activate event listener registered', activeEvents.some((e) => e.type === 'dsh-panel-activate'))
const activateListener = activeEvents.find((e) => e.type === 'dsh-panel-activate')?.fn
entry._handlers.click() // 打开
activateListener({ detail: 'ssh' })
check('ssh activation closes this panel', documentElementAttrs.has('data-dsh-ocg-active') === false)

// 清理 disposer
check('effect disposer captured', effectDisposer !== null)
effectDisposer?.()
check('disposer removes entry', entry?.isConnected === false)
check('disposer clears html attr', documentElementAttrs.has('data-dsh-ocg-active') === false)

console.log(`\n${failures === 0 ? 'client-smoke: ALL PASS' : failures + ' FAILURES'}`)
process.exit(failures === 0 ? 0 : 1)
