/** dsh-opencode-go-usage — OpenCode Go 套餐用量查询插件（类型声明）。 */

/** One usage window (rolling 5h / weekly / monthly). */
export interface UsageWindow {
  /** API-reported status ("ok" when healthy). */
  status: string
  /** Percent of the window limit used (0-100), or null when unknown. */
  percent: number | null
  /** ISO timestamp of the window reset, or null when unknown. */
  resetsAt: string | null
  /** Seconds until the window resets, or null when unknown. */
  resetsInSec: number | null
  /** Dollar usage, present when the API reports it. */
  usageDollars?: number
  /** Dollar limit, present when the API reports it. */
  limitDollars?: number
}

/** Normalized usage payload returned by {@link fetchUsage}. */
export interface UsagePayload {
  rolling: UsageWindow
  weekly: UsageWindow
  monthly: UsageWindow
  /** ISO timestamp of the subscription start, when reported. */
  subscribedAt?: string
}

/** Options snapshot one operation resolves against. */
export interface UsageOptions {
  /** Literal API key from the plugin settings (secret role). */
  apiKey?: string
  /** Auth.json entry id (default "opencode-go"). */
  apiKeyId?: string
  /** opencode auth.json path override. */
  authFile?: string
  /** Usage API endpoint override. */
  baseURL?: string
  /** Request timeout in milliseconds (default 15000). */
  timeoutMs?: number
  /** Optional HTTP(S) proxy URL; empty means direct. */
  proxy?: string
  /** Force IPv4 lookups. */
  forceIPv4?: boolean
}

export const name: string
export const inject: string[]
export const OPENCODE_GUIDANCE: string
export const Config: any

export function apply(ctx: any, config?: Record<string, unknown>): void
export function opencodeUsageTool(resolveOptions: () => UsageOptions): any
export function fetchUsage(options: UsageOptions, signal?: AbortSignal): Promise<UsagePayload & { source: string }>
export function resolveApiKey(options: UsageOptions): Promise<{ key: string; source: string } | null>
export function normalizeUsage(body: unknown): UsagePayload
export const DEFAULT_BASE_URL: string
export const DEFAULT_AUTH_FILE: string
export const DEFAULT_API_KEY_ID: string
