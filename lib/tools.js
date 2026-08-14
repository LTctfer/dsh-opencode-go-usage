/**
 * Agent tools of dsh-opencode-go-usage: `opencode_usage` queries the official
 * OpenCode Go usage API and renders the three rolling windows as a table.
 * The tool is a pure retrieval — one HTTP request, no model turn.
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { fetchUsage, UsageError } from './usage.js'

/** One text content block (the only render shape this tool emits). */
function text(value) {
  return [{ type: 'text', text: value }]
}

/** Human duration like "2h 13m" / "3d 4h" / "45s" from a seconds count. */
function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) return 'unknown'
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3600) % 24
  const days = Math.floor(total / 86400)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

/** Render one window as a table row. */
function renderWindow(window, label) {
  const percent = typeof window.percent === 'number' ? `${window.percent}%` : '?'
  const status = window.status ?? 'unknown'
  const resetAt = typeof window.resetsAt === 'string' ? new Date(window.resetsAt).toLocaleString() : 'unknown'
  return `${label.padEnd(8)} | ${percent.padStart(5)} | ${status.padEnd(6)} | ${formatDuration(window.resetsInSec).padStart(10)} | ${resetAt}`
}

/** Render the tool result: an error line or the windows table. */
export function renderUsage(_args, value) {
  if (value?.success === false) {
    return text(`opencode usage check failed: ${value.error ?? 'unknown error'}`)
  }
  const lines = [
    'OpenCode Go 套餐用量（官方 API，key 来源：' + (value?.source ?? 'unknown') + '）',
    'fetched at: ' + (value?.fetchedAt ?? '?'),
    '',
    'window   |  used | status | resets in  | resets at',
    '---------|-------|--------|------------|-----------------------------',
    renderWindow(value?.rolling ?? {}, 'rolling'),
    renderWindow(value?.weekly ?? {}, 'weekly'),
    renderWindow(value?.monthly ?? {}, 'monthly'),
  ]
  if (typeof value?.subscribedAt === 'string') {
    lines.push('', `subscribed at: ${new Date(value.subscribedAt).toLocaleString()}`)
  }
  return text(lines.join('\n'))
}

/** The window sub-schema shared by all three output windows. */
const WINDOW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', required: true },
    percent: { oneOf: [{ type: 'number' }, { type: 'null' }], required: true },
    resetsAt: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
    resetsInSec: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
    usageDollars: { type: 'number' },
    limitDollars: { type: 'number' },
  },
}

/**
 * The `opencode_usage` tool. `resolveOptions` is a thunk snapshotted once per
 * call, so settings changes apply without re-registering the tool.
 * @param resolveOptions - returns the option snapshot for the next query.
 */
export function opencodeUsageTool(resolveOptions) {
  return defineTool({
    name: 'opencode_usage',
    description: 'Query OpenCode Go plan usage from the official opencode.ai API: returns the rolling (5h), weekly, and monthly ' +
      'usage windows with percent used and reset time. Triggers: opencode 用量 / 套餐 / 额度 / 配额 / 剩余量 / 消耗. ' +
      'No parameters — one call returns all three windows.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          success: { type: 'boolean', required: true },
          error: { type: 'string' },
          source: { type: 'string' },
          fetchedAt: { type: 'string' },
          rolling: WINDOW_SCHEMA,
          weekly: WINDOW_SCHEMA,
          monthly: WINDOW_SCHEMA,
          subscribedAt: { type: 'string' },
        },
      },
      render: renderUsage,
    },
    async execute() {
      try {
        const usage = await fetchUsage(resolveOptions())
        return { success: true, ...usage, fetchedAt: new Date().toISOString() }
      } catch (error) {
        return {
          success: false,
          error: error instanceof UsageError ? error.message : String(error?.message ?? error),
        }
      }
    },
  })
}
