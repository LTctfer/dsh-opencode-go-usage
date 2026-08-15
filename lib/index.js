/**
 * dsh-opencode-go-usage — OpenCode Go 套餐用量查询插件。
 *
 * Registers the `opencode_usage` agent tool (official opencode.ai usage API,
 * Bearer auth, no model turn) plus a system-prompt announcement. The API key
 * resolves from the plugin settings secret, the OPENCODE_GO_API_KEY /
 * OPENCODE_API_KEY environment variables, or opencode's own auth.json
 * (`~/.local/share/opencode/auth.json`, entry "opencode-go" by default) — the
 * same file the opencode CLI writes, so the plugin usually needs zero config.
 *
 * Composition insertion (profile cordis.patch.yml):
 *   - insert:
 *       - id: opencode-go-usage
 *         name: '@dsh-ltctfer/dsh-opencode-go-usage'
 */

import z from '@deepseek-ai/schemastery'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
import { opencodeUsageTool } from './tools.js'
import { makeSettingsRoute, makeUsageRoute } from './routes.js'
import { DEFAULT_API_KEY_ID, DEFAULT_AUTH_FILE, DEFAULT_BASE_URL, UsageError, fetchUsage, normalizeUsage, resolveApiKey } from './usage.js'

export { DEFAULT_API_KEY_ID, DEFAULT_AUTH_FILE, DEFAULT_BASE_URL, UsageError, fetchUsage, normalizeUsage, resolveApiKey } from './usage.js'
export { SETTINGS_API, USAGE_API, makeSettingsRoute, makeUsageRoute } from './routes.js'

/** Stable cordis plugin name. */
export const name = 'opencode-go-usage'

/** Services required before the usage surfaces can mount. */
export const inject = ['webServer', 'tools', 'systemPrompt']

/**
 * Settings namespace of the capability — the section the web settings
 * surface edits.
 */
export const OPENCODE_GO_USAGE_SETTINGS_NAMESPACE = settingsNamespace('dsh-opencode-go-usage')

/** Plugin config, validated by the same-named schemastery schema. */
export const Config = z.object({
  /** Literal OpenCode Go API key (sk-...). Optional — auth.json / env fall back. */
  apiKey: z.string().role('secret'),
  /** Auth.json entry id holding the subscription key. */
  apiKeyId: z.string().default(DEFAULT_API_KEY_ID),
  /** opencode auth.json path (default: ~/.local/share/opencode/auth.json). */
  authFile: z.string().default(DEFAULT_AUTH_FILE),
  /** Usage API endpoint override. */
  baseURL: z.string().default(DEFAULT_BASE_URL),
  /** Request timeout in milliseconds. */
  timeoutMs: z.number().step(1).min(1000).max(60000).default(15000),
  /** Optional HTTP(S) proxy URL (e.g. http://127.0.0.1:7890). Empty = direct. */
  proxy: z.string(),
  /** Force IPv4 lookups — for networks whose IPv6 route is blackholed. */
  forceIPv4: z.boolean().default(false),
  /** When true (default), announce the plugin in the system prompt. */
  announceToAgent: z.boolean().default(true),
  /** Master switch for the tool and announcement. */
  enabled: z.boolean().default(true),
})

/** Schema defaults, re-read for hand-built test contexts. */
const DEFAULTS = {
  apiKeyId: DEFAULT_API_KEY_ID,
  authFile: DEFAULT_AUTH_FILE,
  baseURL: DEFAULT_BASE_URL,
  timeoutMs: 15000,
  forceIPv4: false,
  announceToAgent: true,
  enabled: true,
}

/** Order of the announcement section within the tool-guidance band. */
const SECTION_ORDER = 160

/** Model-facing announcement: plugin presence, capabilities, and limits. */
export const OPENCODE_GUIDANCE =
  '本机已安装 dsh-opencode-go-usage 插件（OpenCode Go 套餐用量查询）：opencode_usage 工具实时查询 opencode.ai 官方用量 API（Bearer 认证，一次 HTTP 请求、无模型消耗），' +
  '返回滚动 5 小时 / 每周 / 每月三个窗口的用量百分比与重置时间；API key 按「插件 apiKey 配置 → OPENCODE_GO_API_KEY / OPENCODE_API_KEY 环境变量 → ' +
  'opencode 认证文件（默认 ~/.local/share/opencode/auth.json 中 opencode-go 条目）」的顺序解析，通常无需配置；网络默认直连（proxy 配置可走代理，forceIPv4 应对 IPv6 黑洞网络）。' +
  '限制：仅查询不消耗额度；数据反映官方计费窗口，可能有延迟。用户提到「opencode 用量 / 套餐 / 额度 / 配额 / 剩余」时即指本插件，请据此协作。'

/**
 * Mount the tool and announcement, honoring the live settings section.
 * @param ctx - host plugin context carrying tools/systemPrompt.
 * @param config - resolved plugin config (schema defaults applied by the loader).
 */
export function apply(ctx, config) {
  // The live source the surfaces read: the settings section once the web
  // settings surface is served, the composition entry otherwise.
  let current = () => config ?? {}
  const resolve = () => {
    const value = current()
    return {
      apiKey: value.apiKey,
      apiKeyId: value.apiKeyId ?? DEFAULTS.apiKeyId,
      authFile: value.authFile ?? DEFAULTS.authFile,
      baseURL: value.baseURL ?? DEFAULTS.baseURL,
      timeoutMs: value.timeoutMs ?? DEFAULTS.timeoutMs,
      proxy: value.proxy,
      forceIPv4: value.forceIPv4 ?? DEFAULTS.forceIPv4,
      announceToAgent: value.announceToAgent ?? DEFAULTS.announceToAgent,
      enabled: value.enabled ?? DEFAULTS.enabled,
    }
  }

  let disposeSection
  let disposeTool
  let disposeRoute

  // Register (or drop) every surface to match the current source. Each group
  // is kept under one disposer: re-registering first tears the old one down
  // so duplicate-name registrations never throw.
  const sync = () => {
    if (disposeSection !== undefined) {
      disposeSection()
      disposeSection = undefined
    }
    if (disposeTool !== undefined) {
      disposeTool()
      disposeTool = undefined
    }
    if (disposeRoute !== undefined) {
      disposeRoute()
      disposeRoute = undefined
    }
    const value = resolve()
    if (!value.enabled) return
    if (value.announceToAgent) {
      disposeSection = ctx.systemPrompt.section({
        name: 'plugin:dsh-opencode-go-usage',
        order: SECTION_ORDER,
        text: OPENCODE_GUIDANCE,
      })
    }
    disposeTool = ctx.effect(
      () => {
        const tool = opencodeUsageTool(() => resolve())
        const dispose = ctx.tools.register(tool)
        return () => { dispose() }
      },
      'dsh-opencode-go-usage: tools',
    )
    disposeRoute = ctx.effect(
      () => {
        const dispose = ctx.webServer.register(makeUsageRoute(() => resolve()))
        return () => { dispose() }
      },
      'dsh-opencode-go-usage: usage route',
    )
  }

  installSettingsSection(ctx, OPENCODE_GO_USAGE_SETTINGS_NAMESPACE, Config, config ?? {}, {
    setSource: (source) => {
      current = source
      sync()
    },
    onChange: sync,
  })

  // Settings bridge route: independent of the enabled switch so the settings
  // page card can always reach its configuration surface (even to re-enable
  // the plugin). The host apiproxy only exposes a hard-coded allowlist of
  // namespaces to the official settingsScope service, so this plugin serves
  // its own describe/mutate contract over the loopback fence.
  ctx.effect(
    () => {
      const dispose = ctx.webServer.register(makeSettingsRoute(ctx, OPENCODE_GO_USAGE_SETTINGS_NAMESPACE))
      return () => { dispose() }
    },
    'dsh-opencode-go-usage: settings route',
  )

  // Initial registration from the composition entry (covers deployments with
  // no settings service, whose installSettingsSection never fires its hooks).
  sync()
}
