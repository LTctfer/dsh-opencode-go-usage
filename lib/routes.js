/**
 * The /api/dsh-opencode-go-usage route family: a single read-only JSON route
 * the browser panel fetches. It carries the same loopback-only trust fence as
 * the ssh route family (plus browser same-origin markers), even though this
 * endpoint only reads usage data — LAN-exposed dsh web deployments must not
 * serve plugin API surfaces to strangers.
 */

import { fetchUsage, UsageError } from './usage.js'

/** Exact path of the usage route (browser half spells the same value). */
export const USAGE_API = '/api/dsh-opencode-go-usage/usage'

/** Loopback literal check plus browser same-origin markers (mirrors the ssh routes' fence). */
function isLoopbackRequest(request) {
  const address = request.socket.remoteAddress
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false
  const host = request.headers.host
  if (typeof host !== 'string') return false
  let hostUrl
  try {
    hostUrl = new URL(`http://${host}`)
  } catch {
    return false
  }
  if (hostUrl.hostname !== '127.0.0.1' && hostUrl.hostname !== 'localhost' && hostUrl.hostname !== '[::1]') return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === hostUrl.host
  } catch {
    return false
  }
}

/** One JSON response. */
function writeJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'referrer-policy': 'no-referrer' })
  res.end(payload)
}

/**
 * Build the usage route. `resolveOptions` is a thunk snapshotted once per
 * request, so settings changes apply without re-registering the route.
 * @param resolveOptions - returns the option snapshot for the next query.
 * @returns the WebRoute to register with ctx.webServer.
 */
export function makeUsageRoute(resolveOptions) {
  return {
    kind: 'exact',
    path: USAGE_API,
    handler: async (req, res) => {
      if (!isLoopbackRequest(req)) {
        writeJson(res, 403, { success: false, error: 'forbidden: loopback-only' })
        return
      }
      if (req.method !== 'GET') {
        writeJson(res, 405, { success: false, error: 'method not allowed' })
        return
      }
      try {
        const usage = await fetchUsage(resolveOptions())
        writeJson(res, 200, { success: true, ...usage, fetchedAt: new Date().toISOString() })
      } catch (error) {
        writeJson(res, 200, {
          success: false,
          error: error instanceof UsageError ? error.message : String(error?.message ?? error),
        })
      }
    },
  }
}
