/**
 * dsh-pet balance bridge for every get-it-for-free channel.
 *
 * dsh-pet ships four built-in balance providers. Anything else has to be
 * registered through `ctx.get('petApi7340').balance.register(...)`. This plugin
 * registers every channel get-it-for-free knows about and maps each reading to
 * dsh-pet's `points` shape.
 *
 * Two reading strategies, no DSH API credential required either way:
 *
 *  1. channel-pack channels (trae, codearts, buddy, lobsterai, qoder, qodercn,
 *     cline, loomy, raccoon, minimax, zcode, gemini, opencode) — the pack already
 *     implements every provider's balance probe as its `credits.balances` RPC. We
 *     call it in-process through the host connection service: an owner peer plus
 *     the shared fetch handler reaches the exact `/api/channel-pack` fetch route
 *     directly, so nothing goes over the authenticated HTTP surface.
 *  2. channels whose helpers are importable (meoo-web, qwenwork, doubao, mimo) and
 *     the workbuddy pair (anonymous loopback `/usage` route) — called directly.
 *
 * The bubble follows the model picked in the current session (bottom-right
 * selector) rather than the default provider stored in agentDefaultModel:
 * whenever dsh-pet asks for any registered provider's balance we resolve the
 * active session's provider first and return that channel's reading. A short
 * poll notices session model changes and asks dsh-pet to refresh.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'

export const name = 'dsh-pet-balance-bridge'
export const inject = ['petApi7340', 'webServer']

const QUIET = { info() {}, warn() {}, error() {}, debug() {} }
/** Exact Fetch route get-it-for-free registers for its channel-pack RPC. */
const PACK_PATH = '/api/channel-pack'
// Follow DSH's own path convention (see dsh-pet src/host/helper/electron.ts):
// $DSH_HOME defaults to ~/.dsh, $DSH_PROFILE defaults to desktop. Every path is
// overridable, so the bridge works on any machine without baked-in user paths.
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const PROFILE_DIR = process.env.DSH_PROFILE_DIR || join(DSH_HOME, 'profiles', process.env.DSH_PROFILE || 'desktop')
const GITF_SRC = pathToFileURL(join(PROFILE_DIR, 'node_modules', 'dsh-get-it-for-free', 'src') + '/').href
const SESSION_ROOT = process.env.DSH_SESSION_ROOT || join(DSH_HOME, 'storages', 'session_projcache', 'sessions')
const mod = path => import(new URL(path, GITF_SRC).href)

// Set from ctx.webServer.getOrigin() inside DSH. Outside DSH, set DSH_WEB_ORIGIN
// explicitly; no host-specific port is baked in.
let WEB_ORIGIN = process.env.DSH_WEB_ORIGIN || ''

/** Set in apply(); the Cordis context the pack transport is resolved from. */
let host = null
/** Cached owner peer + shared fetch handler for the `/api` channel. */
let transport = null

function num(value, label) {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) throw new Error(`balance ${label} is not a finite number`)
  return n
}

/** Two decimals is plenty for a pet bubble; trailing zeros are dropped. */
function fmt(n) {
  const rounded = Math.round(n * 100) / 100
  return String(Object.is(rounded, -0) ? 0 : rounded)
}

function points(provider, total, unit, full) {
  const data = { unit: String(unit ?? ''), total: fmt(num(total, 'total')) }
  if (full !== null && full !== undefined && Number.isFinite(Number(full))) data.full = fmt(Number(full))
  return { ok: true, provider, shape: 'points', data }
}

// ── channel-pack RPC ─────────────────────────────────────────────────────────

/**
 * Resolve the in-process transport for the pack's exact `/api/channel-pack` route.
 *
 * The route is registered by get-it-for-free on the host connection service, and
 * dispatching it needs no launch-token cookie — which is exactly why this works
 * from inside the host process while the same URL over authenticated HTTP answers
 * 401. Two ways in, tried in order:
 *
 *   1. the route table itself (`connection.fetchRoutes`), which hands us the
 *      registered fetch handler with no peer involved;
 *   2. `connection.createSharedFetchHandler('/api')` plus an owner peer, the
 *      documented dispatch path.
 *
 * The route is re-read on every call: get-it-for-free can be reloaded at runtime,
 * which replaces the registration, and a cached closure would then talk to a
 * disposed context. Only the fallback handler and its peer are cached.
 */
function packRoute() {
  const connection = host?.get?.('connection')
  if (connection === undefined || connection === null) {
    throw new Error('channel-pack transport unavailable (connection service missing)')
  }
  const route = connection.fetchRoutes?.get?.(PACK_PATH)
  if (route?.fetch && route.methods?.has?.('POST') === true) return { route }
  return null
}

function packFallback() {
  if (transport !== null) return transport
  const connection = host?.get?.('connection')
  if (typeof connection?.createSharedFetchHandler !== 'function' || typeof connection.createPeer !== 'function') {
    throw new Error('channel-pack route is not registered yet')
  }
  const peer = connection.createPeer({ principal: { kind: 'owner' } })
  transport = { handler: connection.createSharedFetchHandler('/api'), peer }
  return transport
}

async function callChannelPack(method, payload) {
  const envelope = {
    type: 'client-request',
    rpcId: randomUUID(),
    method: 'channel-pack',
    payload: { method, payload },
  }
  const request = new Request(`http://dsh.internal${PACK_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(envelope),
  })
  const direct = packRoute()
  const res = direct !== null
    ? await direct.route.fetch(request)
    : await (() => { const fb = packFallback(); return fb.handler.fetch(request, fb.peer) })()
  if (!res.ok) throw new Error(`channel-pack ${method} http ${res.status}`)
  const body = await res.json()
  const result = body?.result ?? body
  if (result?.ok === false) {
    const message = result?.error?.message ?? result?.error?.code ?? 'unknown error'
    throw new Error(`channel-pack ${method}: ${String(message)}`)
  }
  return result?.value ?? {}
}

const UNIT_BY_PROVIDER = { cline: '$', zcode: 'tokens' }

/** Every pack channel: one `credits.balances` call, pick the first funded account. */
async function channelPackFetch(provider) {
  const value = await callChannelPack('credits.balances', { provider })
  const rows = Array.isArray(value?.accounts) ? value.accounts : []
  if (rows.length === 0) throw new Error(`no ${provider} account`)
  let firstError = ''
  for (const row of rows) {
    if (row?.error && firstError === '') firstError = String(row.error)
    const total = row?.balance?.total
    if (total === undefined || total === null) continue
    const n = Number(total)
    if (!Number.isFinite(n)) continue
    const pkg = Array.isArray(row.balance.packages) ? row.balance.packages[0] : undefined
    const unit = UNIT_BY_PROVIDER[provider] ?? pkg?.unit ?? '积分'
    return points(provider, n, unit)
  }
  throw new Error(firstError || `${provider} balance unavailable`)
}

// ── direct channel helpers ───────────────────────────────────────────────────

async function meooWebFetch(provider) {
  const { createMeooWeb } = await mod('meoo-web/provider.js')
  const inst = createMeooWeb({ logger: QUIET })
  try {
    const r = await inst.credits()
    const rows = Array.isArray(r?.accounts) ? r.accounts : []
    const row = rows.find(a => a?.accountId === r?.activeAccountId) ?? rows[0]
    if (!row) throw new Error('no meoo-web account')
    if (row.error) throw new Error(String(row.error))
    const balance = row.balance ?? {}
    return points(provider, num(balance.total, 'total'), balance.unit || '积分', row.total)
  } finally {
    inst.dispose?.()
  }
}

async function qwenWorkFetch(provider) {
  const { createQwenWork } = await mod('qwenwork/provider.js')
  const inst = createQwenWork({ logger: QUIET })
  try {
    const r = await inst.quota('')
    if (!r?.signedIn) throw new Error(String(r?.reason ?? 'qwenwork not signed in'))
    const q = r.quota ?? {}
    if (q.exceeded) throw new Error('qwenwork quota exceeded')
    return points(provider, num(q.remaining, 'remaining'), q.unit || 'credits', q.total)
  } finally {
    inst.dispose?.()
  }
}

async function doubaoFetch(provider) {
  const { createDoubao } = await mod('doubao/index.js')
  const inst = createDoubao({ logger: QUIET })
  try {
    const r = await inst.status()
    const rows = Array.isArray(r?.accounts) ? r.accounts : []
    const row = rows.find(a => a?.quota?.active) ?? rows[0]
    if (!row) throw new Error('no doubao account')
    if (row.quotaError) throw new Error(String(row.quotaError))
    const q = row.quota ?? {}
    if (q.exhausted) throw new Error('doubao quota exhausted')
    return points(provider, num(q.left, 'left'), '额度', q.total)
  } finally {
    inst.dispose?.()
  }
}

async function mimoFetch(provider) {
  const { createMiMo } = await mod('mimo/provider.js')
  const inst = createMiMo({ logger: QUIET })
  try {
    const r = await inst.status()
    if (!r?.signedIn) throw new Error(String(r?.reason ?? 'mimo not signed in'))
    const q = r.quota ?? {}
    return points(provider, num(q.percent, 'percent'), '%', 100)
  } finally {
    inst.dispose?.()
  }
}

/**
 * WorkBuddy answers a read-only, anonymous, loopback-only route:
 *   GET /plugins/dsh-connect-workbuddy/usage?region=cn|global
 * `credits.total` there is the sum over every credit pack, which is the number
 * the product itself shows. `account-credits` reports a single per-account
 * figure and can disagree with the per-pack sum, so usage wins; the per-account
 * route is only the fallback.
 */
async function workbuddyFetch(provider, region) {
  try {
    const url = new URL('/plugins/dsh-connect-workbuddy/usage', WEB_ORIGIN)
    url.searchParams.set('region', region)
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (res.ok) {
      const body = await res.json()
      const total = body?.credits?.total
      if (total !== undefined && total !== null && Number.isFinite(Number(total))) {
        return points(provider, Number(total), '积分')
      }
    }
  } catch {}

  const url = new URL('/plugins/dsh-connect-workbuddy/account-credits', WEB_ORIGIN)
  url.searchParams.set('region', region)
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`workbuddy credits http ${res.status} (${region})`)
  const body = await res.json()
  const rows = Array.isArray(body?.accounts) ? body.accounts : []
  const row = rows.find(a => a?.selected) ?? rows[0]
  if (!row) throw new Error(`no workbuddy account (${region})`)
  if (typeof row.credits !== 'number') throw new Error(`workbuddy credits unavailable (${region})`)
  return points(provider, num(row.credits, 'credits'), '积分')
}

// ── registry ────────────────────────────────────────────────────────────────

const PACK_CHANNELS = [
  'trae',
  'codearts',
  'buddy',
  'lobsterai',
  'qoder',
  'qodercn',
  'cline',
  'loomy',
  'raccoon',
  'minimax',
  'zcode',
  'gemini',
  'opencode',
]

// dsh-pet 0.4.12+ requires every registered provider to carry a non-empty
// `name` (validateBalanceProvider). 0.4.9 ignores it, so adding it here keeps
// the bridge compatible with both versions.
const PACK_NAMES = {
  trae: 'TRAE', codearts: 'CodeArts', buddy: 'CodeBuddy', lobsterai: 'LobsterAI',
  qoder: 'Qoder', qodercn: 'Qoder CN', cline: 'Cline', loomy: 'Loomy',
  raccoon: 'Raccoon', minimax: 'MiniMax', zcode: 'ZCode', gemini: 'Gemini',
  opencode: 'OpenCode',
}

export const PROVIDERS = [
  { id: 'meoo-web', name: '秒悟 · 网页版', fetch: meooWebFetch },
  { id: 'qwenwork', name: '千问办公', fetch: qwenWorkFetch },
  { id: 'doubao', name: '豆包', fetch: doubaoFetch },
  { id: 'mimo', name: 'MiMo', fetch: mimoFetch },
  { id: 'workbuddy', name: 'WorkBuddy', fetch: provider => workbuddyFetch(provider, 'cn') },
  { id: 'workbuddy-global', name: 'WorkBuddy Global', fetch: provider => workbuddyFetch(provider, 'global') },
  ...PACK_CHANNELS.map(id => ({ id, name: PACK_NAMES[id] || id, fetch: channelPackFetch })),
]

const FETCHERS = new Map(PROVIDERS.map(def => [def.id, def.fetch]))

function sessionModel(id) {
  try {
    const text = readFileSync(join(SESSION_ROOT, `session-${id}.json`), 'utf8')
    const marker = /"modelSelection"[\s\S]*?"lastUsed"\s*:\s*\{[^}]*"provider"\s*:\s*"([^"]+)"[^}]*"model"\s*:\s*"([^"]+)"/.exec(text)
    if (marker) return { provider: marker[1], model: marker[2] }
    const fallback = /"lastUsed"\s*:\s*\{[^}]*"provider"\s*:\s*"([^"]+)"[^}]*"model"\s*:\s*"([^"]+)"/.exec(text)
    if (fallback) return { provider: fallback[1], model: fallback[2] }
  } catch {}
  return null
}

function normalizeProvider(provider) {
  return typeof provider === 'string' ? provider.replace(/^vision-toolkit-/, '') : ''
}

export function activeProvider() {
  const env = process.env.DSH_SESSION_ID
  if (env) {
    const found = sessionModel(env)
    if (found) return normalizeProvider(found.provider)
  }
  try {
    const candidate = readdirSync(SESSION_ROOT)
      .filter(name => name.startsWith('session-') && name.endsWith('.json'))
      .map(name => ({ name, mtime: statSync(join(SESSION_ROOT, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)[0]
    if (candidate) {
      const found = sessionModel(candidate.name.slice(8, -5))
      if (found) return normalizeProvider(found.provider)
    }
  } catch {}
  return ''
}

/**
 * dsh-pet polls the provider from agentDefaultModel, which can differ from the
 * session selector. Resolve the real selection at fetch time so the bubble
 * always shows the selected channel. Returning a result labelled with the
 * requested provider keeps dsh-pet's section shape stable.
 *
 * dsh-pet calls `def.fetch({ provider })` (see its balance/index.ts:64), but a
 * bare id is accepted too so this stays callable by hand.
 */
export async function followSelectedFetch(request) {
  const requested = typeof request === 'string' ? request : request?.provider
  const selected = activeProvider()
  const key = FETCHERS.has(selected) ? selected : normalizeProvider(requested)
  const fetcher = FETCHERS.get(key)
  if (fetcher === undefined) throw new Error(`no balance source for provider ${key || '(empty)'}`)
  const result = await fetcher(key)
  return { ...result, provider: typeof requested === 'string' ? requested : key }
}

export function apply(ctx) {
  return ctx.effect(() => {
    host = ctx
    if (ctx.webServer?.getOrigin) {
      try { WEB_ORIGIN = ctx.webServer.getOrigin() } catch {}
    }

    if (!ctx.get('connection')?.createSharedFetchHandler) {
      ctx.logger?.warn?.('[dsh-pet-balance-bridge] connection service not provided yet; pack channels resolve it lazily')
    }

    const api = ctx.get('petApi7340')
    if (!api?.balance?.register) throw new Error('petApi7340.balance.register is unavailable')

    const disposers = PROVIDERS.map(def =>
      api.balance.register({ id: def.id, name: def.name, fetch: followSelectedFetch }),
    )

    let last = activeProvider()
    const poll = setInterval(async () => {
      const current = activeProvider()
      if (!current || current === last) return
      last = current
      try {
        await fetch(new URL('/dsh-pet-7340/balance', WEB_ORIGIN), {
          method: 'POST',
          signal: AbortSignal.timeout(5_000),
        })
      } catch {}
    }, 2_000)
    poll.unref?.()

    return () => {
      clearInterval(poll)
      for (const dispose of disposers) dispose?.()
      try { transport?.peer?.dispose?.() } catch {}
      transport = null
      host = null
    }
  })
}
