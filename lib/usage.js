/**
 * OpenCode Go usage client for dsh.
 *
 * Resolves the API key (plugin config secret → OPENCODE_GO_API_KEY /
 * OPENCODE_API_KEY environment variables → opencode's own auth.json) and
 * calls the official usage endpoint:
 *
 *   GET https://opencode.ai/zen/go/v1/usage
 *   Authorization: Bearer sk-...
 *
 * The live response shape (as of 2026-08):
 *   { "usage": {
 *       "rolling": { "status": "ok", "percent": 0,  "resetsAt": "…" },
 *       "weekly":  { "status": "ok", "percent": 26, "resetsAt": "…" },
 *       "monthly": { "status": "ok", "percent": 15, "resetsAt": "…" } } }
 *
 * The parser also tolerates the older field names seen in the wild
 * (usagePercent / resetInSec / usageDollars / limitDollars) so a format
 * change on the server side degrades gracefully instead of failing.
 */

import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import dns from 'node:dns'
import { Agent, ProxyAgent } from 'undici'

/** Official usage endpoint. */
export const DEFAULT_BASE_URL = 'https://opencode.ai/zen/go/v1/usage'

/** opencode CLI stores its credentials here on every platform (XDG-style). */
export const DEFAULT_AUTH_FILE = path.join(os.homedir(), '.local', 'share', 'opencode', 'auth.json')

/** Auth.json entry holding the OpenCode Go subscription key. */
export const DEFAULT_API_KEY_ID = 'opencode-go'

/** Attribution header sent on every request. */
const USER_AGENT = 'deepseek-harness/opencode-go-usage/0.1.0'

/** Error carrying a stable machine-readable code for the tool layer. */
export class UsageError extends Error {
  constructor(message, code, options) {
    super(message, options)
    this.code = code
  }
}

/**
 * Resolve the API key for one operation, in order:
 *   1. literal `apiKey` from the plugin settings (secret role);
 *   2. `OPENCODE_GO_API_KEY` environment variable;
 *   3. `OPENCODE_API_KEY` environment variable;
 *   4. the `apiKeyId` entry of the opencode auth file (default path above,
 *      overridable via `authFile`).
 * @param options - the caller's option snapshot.
 * @returns the key plus a human-readable source tag, or null when nothing matched.
 */
export async function resolveApiKey(options) {
  if (typeof options.apiKey === 'string' && options.apiKey.length > 0) {
    return { key: options.apiKey, source: 'plugin config' }
  }
  if (typeof process.env.OPENCODE_GO_API_KEY === 'string' && process.env.OPENCODE_GO_API_KEY.length > 0) {
    return { key: process.env.OPENCODE_GO_API_KEY, source: 'env OPENCODE_GO_API_KEY' }
  }
  if (typeof process.env.OPENCODE_API_KEY === 'string' && process.env.OPENCODE_API_KEY.length > 0) {
    return { key: process.env.OPENCODE_API_KEY, source: 'env OPENCODE_API_KEY' }
  }
  const authFile = typeof options.authFile === 'string' && options.authFile.length > 0
    ? options.authFile
    : DEFAULT_AUTH_FILE
  const apiKeyId = typeof options.apiKeyId === 'string' && options.apiKeyId.length > 0
    ? options.apiKeyId
    : DEFAULT_API_KEY_ID
  try {
    const raw = await readFile(authFile, 'utf8')
    const parsed = JSON.parse(raw)
    const entry = parsed !== null && typeof parsed === 'object' ? parsed[apiKeyId] : undefined
    if (typeof entry?.key === 'string' && entry.key.length > 0) {
      return { key: entry.key, source: `opencode auth file (${authFile}, "${apiKeyId}")` }
    }
    if (Array.isArray(entry?.tokens) && typeof entry.tokens[0] === 'string' && entry.tokens[0].length > 0) {
      return { key: entry.tokens[0], source: `opencode auth file (${authFile}, "${apiKeyId}")` }
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      throw new UsageError(`cannot read opencode auth file: ${String(error)}`, 'AUTH_FILE_ERROR', { cause: error })
    }
  }
  return null
}

/**
 * Normalize one usage window from the API into the stable shape the tool
 * surface renders. Unknown windows degrade to nulls rather than throwing.
 * @param raw - the raw window object (rolling/weekly/monthly).
 * @returns the normalized window.
 */
function normalizeWindow(raw) {
  if (raw === null || typeof raw !== 'object') {
    return { status: 'unknown', percent: null, resetsAt: null, resetsInSec: null }
  }
  const percent = typeof raw.percent === 'number'
    ? raw.percent
    : typeof raw.usagePercent === 'number' ? raw.usagePercent : null
  const resetsAt = typeof raw.resetsAt === 'string' && raw.resetsAt.length > 0 ? raw.resetsAt : null
  const resetsInSec = resetsAt !== null
    ? Math.max(0, Math.round((new Date(resetsAt).getTime() - Date.now()) / 1000))
    : typeof raw.resetInSec === 'number' ? raw.resetInSec : null
  const window = { status: typeof raw.status === 'string' ? raw.status : 'unknown', percent, resetsAt, resetsInSec }
  if (typeof raw.usageDollars === 'number') window.usageDollars = raw.usageDollars
  if (typeof raw.limitDollars === 'number') window.limitDollars = raw.limitDollars
  return window
}

/**
 * Normalize a parsed usage response body into {rolling, weekly, monthly[, subscribedAt]}.
 * @param body - the parsed JSON response.
 * @returns the normalized usage payload.
 */
export function normalizeUsage(body) {
  const usage = body?.usage !== null && typeof body?.usage === 'object' ? body.usage : (body ?? {})
  const out = {
    rolling: normalizeWindow(usage.rolling),
    weekly: normalizeWindow(usage.weekly),
    monthly: normalizeWindow(usage.monthly),
  }
  if (typeof body?.subscribedAt === 'string' && body.subscribedAt.length > 0) out.subscribedAt = body.subscribedAt
  return out
}

/** Cached proxy dispatcher (one agent per proxy URL, reused for pooling). */
let cachedProxy
let cachedDispatcher

/**
 * Return the undici dispatcher for one operation: a cached ProxyAgent when a
 * proxy URL is configured, an IPv4-only Agent when `forceIPv4` is set (for
 * networks whose IPv6 route is blackholed — DNS answers AAAA first and the
 * connect would otherwise hang), or undefined for the default direct fetch.
 * @param options - the caller's option snapshot.
 * @returns the dispatcher, or undefined.
 */
export function dispatcherFor(options) {
  if (typeof options.proxy === 'string' && options.proxy.length > 0) {
    if (cachedProxy === options.proxy) return cachedDispatcher
    if (cachedDispatcher !== undefined) {
      cachedDispatcher.close?.().catch(() => {})
    }
    cachedProxy = options.proxy
    cachedDispatcher = new ProxyAgent(options.proxy)
    return cachedDispatcher
  }
  if (options.forceIPv4 === true) {
    return new Agent({
      connect: {
        lookup: (hostname, lookupOptions, callback) => {
          dns.lookup(hostname, { ...lookupOptions, family: 4 }, callback)
        },
      },
    })
  }
  return undefined
}

/**
 * Fetch and normalize the OpenCode Go usage from the official API.
 * @param options - resolved plugin options (apiKey/apiKeyId/authFile/baseURL/timeoutMs/proxy/forceIPv4).
 * @param signal - optional external abort signal; defaults to AbortSignal.timeout.
 * @returns the normalized usage plus the credential source tag.
 */
export async function fetchUsage(options, signal) {
  const resolved = await resolveApiKey(options)
  if (resolved === null) {
    throw new UsageError(
      'no OpenCode Go API key found: set the plugin "apiKey" config, export OPENCODE_GO_API_KEY / OPENCODE_API_KEY, ' +
      `or store the key in the opencode auth file (${DEFAULT_AUTH_FILE}, entry "${DEFAULT_API_KEY_ID}")`,
      'NO_KEY',
    )
  }
  const baseURL = typeof options.baseURL === 'string' && options.baseURL.length > 0 ? options.baseURL : DEFAULT_BASE_URL
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 15000
  const dispatcher = dispatcherFor(options)
  let response
  try {
    response = await fetch(baseURL, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${resolved.key}`,
        accept: 'application/json',
        'user-agent': USER_AGENT,
      },
      signal: signal ?? AbortSignal.timeout(timeoutMs),
      ...(dispatcher !== undefined ? { dispatcher } : {}),
    })
  } catch (error) {
    if (signal?.aborted === true || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new UsageError('opencode usage request aborted', 'ABORTED', { cause: error })
    }
    throw new UsageError(`opencode usage request failed: ${String(error)}`, 'REQUEST_FAILED', { cause: error })
  }
  if (response.status === 401 || response.status === 403) {
    throw new UsageError(`opencode usage authorization failed (HTTP ${response.status}): the API key was rejected`, 'UNAUTHORIZED')
  }
  if (!response.ok) {
    let snippet = ''
    try {
      const parsed = await response.json()
      if (typeof parsed?.error === 'string' && parsed.error.length > 0) snippet = parsed.error
      else if (typeof parsed?.error?.message === 'string' && parsed.error.message.length > 0) snippet = parsed.error.message
    } catch {
      // non-JSON error body — fall through to the generic message
    }
    throw new UsageError(`opencode usage API error (HTTP ${response.status})${snippet !== '' ? `: ${snippet}` : ''}`, 'HTTP_ERROR')
  }
  let body
  try {
    body = await response.json()
  } catch (error) {
    throw new UsageError(`opencode usage returned an unprocessable response body: ${String(error)}`, 'BAD_RESPONSE', { cause: error })
  }
  return {
    ...normalizeUsage(body),
    source: resolved.source,
  }
}
