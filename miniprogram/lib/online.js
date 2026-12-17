const config = require('./cloud-config')
const privacy = require('./privacy')
// A simulator login or consent to another environment must not trigger a real login.
const target = config.local ? 'local.' + config.localActor : config.env + '.' + config.service
// The old single "agree and log in" button did not capture separate choices.
// Never use its saved flag to sign in after upgrading.
const consentKey = 'zmp.v3.agreements.' + privacy.agreementVersion + '.' + privacy.noticeVersion + '.' + target
const pendingKey = 'zmp.v3.pending.'
const warmWindow = 5 * 60 * 1000
// Cold gateways can reject several requests immediately. Space out only foreground
// login probes and stay within the old two-request (2 x 16 s) waiting budget.
const healthBudget = 32000
const retryGaps = [1000, 2000, 4000, 5000, 7000, 9000]
let session
let refreshing
let cloudReady = false
let serviceVersion = ''
let healthTask
let stopChecking
let healthyUntil = 0
let nextWarmupAt = 0
let generation = 0
let checkPrivacy = true
let inBackground = false

function onBackground() {
  inBackground = true
  checkPrivacy = true
  if (stopChecking) stopChecking(issue('已暂停连接，返回后请重试'))
  nextWarmupAt = Date.now() + warmWindow
}

function issue(message, code = 'NETWORK') {
  const error = new Error(message)
  error.code = code
  return error
}

function local() {
  if (!config.local) return false
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion === 'develop' &&
      wx.getDeviceInfo().platform === 'devtools'
  } catch (e) { return false }
}

function enabled() { return config.local ? local() : !!(config.env && config.service) }
function notice() {
  try { return wx.getStorageSync(consentKey) } catch (e) { return false }
}
function consented() { return [true, 'legacy'].includes(notice()) }
function supportsErasure() { return local() || serviceVersion === privacy.noticeVersion }
function ready() { return !!session || (enabled() && consented()) }
function identity() {
  return session ? { accountScope: session.accountScope, nickname: session.nickname } : null
}
// A remembered consent flag is not a session. Recheck privacy on foreground resume.
function activeIdentity() {
  return session && !checkPrivacy && session.expiresAt > Date.now() + 20000 ? identity() : null
}
function init() {
  if (!enabled()) throw issue('联机尚未配置，可以先用本机记分', 'CONFIG')
  if (!local() && !cloudReady) {
    if (!wx.cloud || !wx.cloud.callContainer) throw issue('请升级微信以使用云托管', 'CONFIG')
    wx.cloud.init({ env: config.env, traceUser: false })
    cloudReady = true
  }
}

function requestId() {
  // An idempotency key is for deduplication only. Session, invitation and socket secrets are server-generated.
  let seed = Date.now()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const n = (seed + Math.floor(Math.random() * 16)) % 16
    seed = Math.floor(seed / 16)
    return (c === 'x' ? n : (n & 3) | 8).toString(16)
  })
}

function code() {
  if (local()) return Promise.resolve('dev:' + config.localActor)
  return new Promise((resolve, reject) => {
    const fail = () => reject(issue('微信登录失败，请重试', 'LOGIN'))
    wx.login({ timeout: 8000, success: res => res.code ? resolve(res.code) : fail(), fail })
  })
}

// A rejected one-time WeChat code does not invalidate our existing room session.
// Only an explicit code rejection permits one fresh attempt. Never retry a timeout or 503 here.
async function withLoginCode(submit) {
  const gen = generation
  const attempt = async () => {
    if (gen !== generation) throw issue('已退出登录', 'ACCOUNT')
    const value = await code()
    if (gen !== generation) throw issue('已退出登录', 'ACCOUNT')
    return submit(value)
  }
  try { return await attempt() } catch (err) {
    if (err.code !== 'WECHAT_CODE' || err.status !== 401) throw err
    return attempt()
  }
}

function jsonBody(data) {
  if (typeof data === 'string' && /^\s*[\[{]/.test(data)) {
    try { return JSON.parse(data) } catch (e) { /* Never treat a template page as a service. */ }
  }
  return data
}

function request(method, path, { data, token, key, wait = 16000 } = {}) {
  init()
  const header = { 'content-type': 'application/json' }
  if (token) header.Authorization = 'Bearer ' + token
  if (key) header['Idempotency-Key'] = key
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(issue('暂未收到回执，请核对网络')), wait)
    const success = res => {
      clearTimeout(timeout)
      const statusCode = Number(res && res.statusCode)
      const body = jsonBody(res && res.data)
      if (path === '/health') {
        if (statusCode >= 200 && statusCode < 300 && body && body.status === 'UP') return resolve(body)
        const err = healthError(statusCode, body)
        if (Number.isInteger(statusCode)) err.status = statusCode
        return reject(err)
      }
      if (statusCode >= 200 && statusCode < 300) return resolve(body)
      const authError = body && body.code === 'WECHAT_CODE' ? 'WECHAT_CODE' : 'AUTH'
      const err = issue((body && body.message) || '服务暂时不可用',
        statusCode === 401 ? authError : statusCode >= 500 ? 'NETWORK' : (body && body.code) || 'REQUEST')
      err.status = statusCode
      reject(err)
    }
    const fail = err => {
      clearTimeout(timeout)
      if (path === '/health' && err && /\bSERVICE_NOT_READY\b/.test(err.errMsg || '')) {
        return reject(unavailable('STARTING', true))
      }
      reject(issue('连接失败，请检查网络后重试'))
    }
    const params = { method, header, success, fail }
    if (path === '/health') params.timeout = Math.min(15000, wait)
    if (data !== undefined) params.data = data
    try {
      if (local()) {
        wx.request({ ...params, timeout: 15000, url: 'http://127.0.0.1:' + config.localPort + path })
      } else {
        header['X-WX-SERVICE'] = config.service
        const task = wx.cloud.callContainer({ ...params, config: { env: config.env }, path })
        // Some SDKs also return a promise when callbacks are supplied. Only consume a real response.
        if (task && typeof task.then === 'function') task.then(res => { if (res) success(res) }, fail)
      }
    } catch (e) { fail(e) }
  })
}

function raw(method, path, data, token, key) {
  return request(method, '/v1' + path, { data, token, key })
}

// Only a fixed label or HTTP status can appear in the message, never a gateway payload.
function unavailable(reason, retryable = false) {
  const err = issue('联机服务暂未就绪（' + reason + '），请稍后重试或先用本机记分', 'UNAVAILABLE')
  err.retryable = retryable
  return err
}

function healthError(status, body) {
  const retry = [408, 500, 502, 503, 504].includes(status)
  if (status >= 400 && status < 500 && status !== 408) return unavailable('H' + status)
  if (body === 'SERVICE_NOT_READY' || (body && (body.code === 'SERVICE_NOT_READY' || body.error === 'SERVICE_NOT_READY'))) {
    return unavailable('STARTING', true)
  }
  if (body && body.status === 'DOWN') return unavailable('DOWN', true)
  if (Number.isInteger(status) && status >= 400 && status <= 599) return unavailable('H' + status, retry)
  return unavailable('FORMAT')
}

function probe(wait = 16000) {
  if (healthTask) return healthTask
  const gen = generation
  const task = request('GET', '/health', { wait: Math.min(16000, wait) }).then(health => {
    if (gen !== generation) throw issue('已退出登录', 'ACCOUNT')
    serviceVersion = health.privacyVersion || '1'
    healthyUntil = Date.now() + warmWindow
  }).finally(() => {
    if (healthTask === task) healthTask = null
  })
  healthTask = task
  return task
}

async function warmup() {
  // No heartbeat: only the first foreground entry and returns from a long absence.
  inBackground = false
  if (config.local || !enabled() || Date.now() < nextWarmupAt) return
  nextWarmupAt = Date.now() + warmWindow
  try { await probe() } catch (err) { /* Offline use stays silent. A later login can check again. */ }
}

// A passive warmup never enters this loop. Concurrent sign-ins share one login.
async function checkCloudService(gen, onChecking) {
  if (local() || (Date.now() < healthyUntil && !healthTask)) return
  const deadline = Date.now() + healthBudget
  let timer, stop, networkRetried = false
  const stopped = new Promise((resolve, reject) => { stop = reject })
  stopChecking = stop
  try {
    if (onChecking) onChecking(() => stop(issue('已取消连接', 'CANCELLED')))
    for (let i = 0; ; i++) {
      const start = Date.now()
      if (start >= deadline) throw unavailable('TIMEOUT')
      try {
        await Promise.race([probe(deadline - start), stopped])
        return
      } catch (err) {
        // A generic network failure gets just one retry. Only known startup
        // conditions warrant waiting through the full backoff sequence.
        const retry = err.retryable || (!networkRetried && err.code === 'NETWORK')
        if (!retry || i >= retryGaps.length || gen !== generation || checkPrivacy) throw err
        if (err.code === 'NETWORK') networkRetried = true
        const delay = Math.max(0, start + retryGaps[i] - Date.now())
        if (Date.now() + delay + 1000 > deadline) throw err
        if (delay) await Promise.race([new Promise(resolve => { timer = setTimeout(resolve, delay) }), stopped])
      }
    }
  } finally {
    clearTimeout(timer)
    if (stopChecking === stop) stopChecking = null
    if (onChecking) onChecking(null)
  }
}

async function login(allow = false, onChecking) {
  const active = activeIdentity()
  if (active) return active
  if (refreshing) return refreshing
  if (!allow && !session && !consented()) throw issue('请先同意使用微信登录', 'CONSENT')
  if (!enabled()) throw issue('联机尚未配置，可以先用本机记分', 'CONFIG')
  const gen = generation
  const load = (async () => {
    if (!local()) await privacy.authorize(allow)
    if (gen !== generation) throw issue('已退出登录', 'ACCOUNT')
    if (inBackground) throw issue('已暂停连接，返回后请重试')
    checkPrivacy = false
    if (session && session.expiresAt > Date.now() + 20000) return identity()
    init()
    await checkCloudService(gen, onChecking)
    if (gen !== generation) throw issue('已退出登录', 'ACCOUNT')
    if (checkPrivacy) throw issue('已暂停连接，返回后请重试')
    // A previous deployment only accepts the v1 request. Never downgrade a v2
    // automatic resume to an endpoint that would create a missing account.
    const legacy = !supportsErasure()
    if (legacy && !allow && notice() !== 'legacy') {
      throw issue('服务版本已变更，请重新同意登录', 'CONSENT')
    }
    const reply = await withLoginCode(value => raw('POST', '/sessions/wechat', legacy
      ? { code: value, noticeVersion: '1' }
      : { code: value, noticeVersion: privacy.noticeVersion, resumeOnly: !allow }))
    if (gen !== generation) throw issue('已退出登录', 'ACCOUNT')
    if (!reply || !reply.token || !reply.accountScope) throw issue('登录响应无效')
    session = reply
    try { wx.setStorageSync(consentKey, legacy ? 'legacy' : true) } catch (e) { /* in memory only */ }
    return identity()
  })()
  refreshing = load
  try { return await load } catch (err) {
    if (gen === generation && (err.code === 'ACCOUNT_GONE' || err.code === 'CONSENT')) forget()
    throw err
  } finally { if (refreshing === load) refreshing = null }
}

async function call(method, path, data, key, scope) {
  const before = scope || (session && session.accountScope)
  await login()
  const auth = session
  if (!auth || (before && before !== auth.accountScope)) throw issue('账号已切换，请重新进入', 'ACCOUNT')
  const gen = generation
  let response
  try {
    response = await raw(method, path, data, auth.token, key)
  } catch (err) {
    if (err.code !== 'AUTH' || gen !== generation) throw err
    if (session === auth) session = null
    await login()
    if (!session || auth.accountScope !== session.accountScope || gen !== generation) throw issue('账号已切换', 'ACCOUNT')
    response = await raw(method, path, data, session.token, key)
  }
  if (!session || gen !== generation || auth.accountScope !== session.accountScope) throw issue('账号已切换', 'ACCOUNT')
  return response
}

async function profile() {
  const info = await call('GET', '/me')
  if (session && session.accountScope === info.accountScope) session.nickname = info.nickname
  return info
}
async function rename(nickname, avatar, scope) {
  const before = await login()
  if (scope && scope !== before.accountScope) throw issue('账号已切换，请重新进入', 'ACCOUNT')
  const changes = { nickname: nickname.trim() }
  if (avatar !== undefined) changes.avatar = avatar
  const info = await withLoginCode(value =>
    call('PUT', '/me', { code: value, ...changes }, undefined, before.accountScope))
  if (session && session.accountScope === info.accountScope) session.nickname = info.nickname
  return info
}
function removeKey(key) {
  try { wx.removeStorageSync(key) } catch (e) {
    try { wx.setStorageSync(key, '') } catch (err) { /* storage unavailable */ }
  }
}
function forget() {
  generation++
  if (stopChecking) stopChecking(issue('已退出登录', 'ACCOUNT'))
  session = null
  refreshing = null
  healthTask = null
  healthyUntil = 0
  serviceVersion = ''
  checkPrivacy = true
  if (wx.removeTabBarBadge) wx.removeTabBarBadge({ index: 1, fail() {} })
  removeKey(consentKey)
  removeKey('zmp.v3.notice.2.' + target)
  removeKey('zmp.v3.notice.1.' + target)
}
async function logout() {
  const old = session
  forget()
  if (old) await raw('DELETE', '/sessions/current', undefined, old.token)
}

async function erase(scope, accountScope) {
  if (!['HISTORY', 'ACCOUNT'].includes(scope)) throw issue('请选择要清除的数据', 'INVALID')
  if (!accountScope || !session || session.accountScope !== accountScope) throw issue('账号已切换，请重新进入', 'ACCOUNT')
  const gen = generation
  const current = await login()
  if (gen !== generation || current.accountScope !== accountScope) throw issue('账号已切换，请重新进入', 'ACCOUNT')
  if (!supportsErasure()) throw issue('当前服务暂不支持自助删除，请通过隐私反馈联系开发者', 'UNAVAILABLE')
  const auth = session
  try {
    // Never queue this operation as a recoverable room command or replay a lost response.
    const result = await withLoginCode(value => raw('POST', '/me/erase', { code: value, scope }, auth.token))
    if (!result || result.scope !== scope) throw issue('无法确认操作结果')
    if (scope === 'ACCOUNT') {
      const key = pendingKey + accountScope
      delete memory[key]
      removeKey(key)
      if (gen === generation) forget()
    }
    return result
  } catch (err) {
    if (err.code === 'AUTH' || err.code === 'NETWORK') {
      if (gen === generation && (scope === 'ACCOUNT' || err.code === 'AUTH')) forget()
      throw issue('未能确认操作结果，请重新核实账号状态', 'UNCONFIRMED')
    }
    throw err
  }
}

// Preserve the same actor, command and UUID through a lost response. Never replay in a different account.
const memory = {}
function pending() {
  if (!session) return null
  const k = pendingKey + session.accountScope
  if (Object.prototype.hasOwnProperty.call(memory, k)) return memory[k]
  try { return wx.getStorageSync(k) || null } catch (e) { return null }
}
function savePending(k, item) {
  memory[k] = item
  try { wx.setStorageSync(k, item || '') } catch (e) { /* keep this attempt in memory */ }
}
async function write(path, data, retry = false) {
  const { accountScope } = await login()
  const k = pendingKey + accountScope
  let item = pending()
  if (item && !retry) throw issue('上一笔尚未收到回执，请先核实', 'PENDING')
  if (!item && retry) throw issue('上一笔已核实，请刷新', 'STALE')
  if (!item) {
    item = { path, data, id: requestId(), created: Date.now() }
    savePending(k, item)
  }
  if (Date.now() - item.created > 24 * 3600 * 1000) {
    savePending(k, null)
    throw issue('请求已过期，请核对牌桌明细', 'STALE')
  }
  try {
    const reply = await call('POST', item.path, item.data, item.id, accountScope)
    if (memory[k] && memory[k].id === item.id) savePending(k, null)
    else if (!memory[k]) savePending(k, null)
    return reply
  } catch (err) {
    if (err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 429) savePending(k, null)
    if (err.status === 429 && err.code === 'LIMIT') savePending(k, null)
    throw err
  }
}

async function socket() {
  init()
  if (local()) return wx.connectSocket({ url: 'ws://127.0.0.1:' + config.localPort + '/v1/live', complete() {} })
  if (!wx.cloud.connectContainer) throw issue('使用定时同步')
  const result = await wx.cloud.connectContainer({ config: { env: config.env }, service: config.service, path: '/v1/live' })
  return result.socketTask
}

// Discovery, invitations and phone previews all require a live account session.
function discover(method, path, data) {
  if (!/^\/discover\/(cups|cities|cup|phone)(\?|$)/.test(path)) throw issue('请检查赛事入口', 'INVALID')
  return call(method, path, data)
}

async function eventWrite(path, data, key, scope) {
  const moderate = !data.type || ['ADD', 'CORRECT'].includes(data.type) ||
    (data.type === 'PLAN' && data.plans.some(p => p.desk))
  if (!moderate) return call('POST', path, data, key, scope)
  await login()
  return withLoginCode(verifyCode => call('POST', path, { ...data, verifyCode }, key, scope))
}

module.exports = { local, enabled, ready, identity, activeIdentity, warmup, onBackground, login, profile, rename, logout, erase, supportsErasure,
  call, write, pending, socket, issue, discover, eventWrite, requestId }
