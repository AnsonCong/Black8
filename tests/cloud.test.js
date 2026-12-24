const test = require('node:test')
const assert = require('node:assert/strict')
const { launch, mockDevice, restart, tap, chooseAgreements } = require('./helpers')

function client(t, overrides = {}, disk) {
  restart()
  t.after(restart)
  const device = mockDevice(disk)
  const config = require('../miniprogram/lib/cloud-config')
  Object.assign(config, { env: 'test-env', service: 'test-service', local: false }, overrides)
  const calls = []
  wx.requirePrivacyAuthorize = options => options.success({})
  wx.getPrivacySetting = options => options.success({ needAuthorization: false })
  wx.login = options => { calls.push('wx.login'); options.success({ code: 'sample' }) }
  wx.request = () => assert.fail('云端请求不应访问公网域名或本机')
  wx.cloud = {
    init(options) { calls.push('init'); assert.equal(options.env, config.env) },
    callContainer(options) {
      assert.equal(options.config.env, config.env)
      assert.equal(options.header['X-WX-SERVICE'], config.service)
      calls.push(options.method + ' ' + options.path)
      if (options.path === '/health') {
        assert.equal(options.data, undefined)
        assert.equal(options.header.Authorization, undefined)
        return Promise.resolve(device.health)
      }
      if (options.path === '/v1/sessions/wechat') {
        assert.equal(options.data.code, 'sample')
        return Promise.resolve({ statusCode: 200, data: {
          token: 'test-session', accountScope: 'test-user', nickname: '青竹', expiresAt: Date.now() + 60000
        } })
      }
      if (options.path === '/v1/me') {
        assert.equal(options.header.Authorization, 'Bearer test-session')
        return Promise.resolve({ statusCode: 200, data: { accountScope: 'test-user', nickname: '青竹' } })
      }
      assert.fail('意外的请求路径 ' + options.path)
    }
  }
  return { api: require('../miniprogram/lib/online'), device, calls }
}

const privacyReady = { statusCode: 200, data: { status: 'UP', privacyVersion: '2' } }
const tick = () => new Promise(resolve => setImmediate(resolve))

function openApp() {
  let app
  global.App = definition => { app = definition }
  try { require('../miniprogram/app') } finally { delete global.App }
  app.onShow()
  return app
}

test('首次进入仅查健康状态，反复切回不补拉，放置一天也不保活', async t => {
  const { api, device, calls } = client(t)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  device.health = privacyReady
  let privacyCalls = 0
  wx.requirePrivacyAuthorize = wx.getPrivacySetting = () => { privacyCalls++ }
  const app = openApp()
  await tick()
  assert.deepEqual(calls, ['init', 'GET /health'])
  assert.equal(api.identity(), null)
  assert.equal(api.ready(), false)
  assert.equal(device.disk.size, 0)
  assert.equal(privacyCalls, 0)
  assert.deepEqual(device.events, [])
  app.onShow()
  t.mock.timers.tick(3600000)
  app.onHide()
  t.mock.timers.tick(299999)
  app.onShow()
  app.onHide()
  t.mock.timers.tick(86400000)
  assert.deepEqual(calls, ['init', 'GET /health'])
  app.onShow()
  await tick()
  assert.deepEqual(calls, ['init', 'GET /health', 'GET /health'])
  assert.equal(privacyCalls, 0)
})

test('打开后立即登录复用预热，服务就绪后才取微信码，已就绪也不重复检查', async t => {
  const { api, device, calls } = client(t)
  let finish
  device.health = new Promise(resolve => { finish = resolve })
  openApp()
  const login = api.login(true)
  const other = api.login(true)
  await tick()
  assert.deepEqual(calls, ['init', 'GET /health'])
  finish(privacyReady)
  await Promise.all([login, other])
  assert.deepEqual(calls, ['init', 'GET /health', 'wx.login', 'POST /v1/sessions/wechat'])
  const later = client(t)
  later.device.health = privacyReady
  openApp()
  await tick()
  await later.api.login(true)
  assert.deepEqual(later.calls, calls)
})

test('只用本机计分不会定时保活，预热过期后尝试登录会再次检查', async t => {
  const { api, device, calls } = client(t)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  device.health = privacyReady
  openApp()
  await tick()
  t.mock.timers.tick(3600000)
  assert.deepEqual(calls, ['init', 'GET /health'])
  await api.login(true)
  assert.deepEqual(calls, ['init', 'GET /health', 'GET /health', 'wx.login', 'POST /v1/sessions/wechat'])
})

test('预热和登录共用的请求超时后，若已切后台就不再补查', async t => {
  const { api, device, calls } = client(t)
  let fail
  device.health = new Promise((resolve, reject) => { fail = reject })
  const app = openApp()
  const login = api.login(true)
  await tick()
  app.onHide()
  fail(new Error('timeout'))
  await assert.rejects(login, { code: 'NETWORK' })
  assert.deepEqual(calls, ['init', 'GET /health'])
})

test('单独预热失败时不弹窗、不自动重试，用户登录后再检查；未配置、调试环境、旧 SDK 不阻塞启动', async t => {
  const { api, device, calls } = client(t)
  device.health = Promise.reject(new Error('timeout'))
  openApp()
  await tick()
  assert.deepEqual(calls, ['init', 'GET /health'])
  assert.deepEqual(device.events, [])
  device.health = privacyReady
  await api.login(true)
  assert.deepEqual(calls, ['init', 'GET /health', 'GET /health', 'wx.login', 'POST /v1/sessions/wechat'])
  for (const config of [{ local: true }, { env: '' }, { service: '' }, {}]) {
    const trial = client(t, config)
    if (!Object.keys(config).length) delete wx.cloud
    openApp()
    await tick()
    assert.deepEqual(trial.calls, [])
    assert.deepEqual(trial.device.events, [])
    assert.equal(trial.api.ready(), false)
  }
})

test('健康检查超时补查，过期响应不能覆盖服务版本', async t => {
  const { api, calls } = client(t)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const original = wx.cloud.callContainer
  const probes = []
  wx.cloud.callContainer = o => {
    if (o.path !== '/health') return original(o)
    assert.equal(o.timeout, 15000)
    probes.push(o)
  }
  openApp()
  const login = api.login(true)
  await tick()
  assert.equal(probes.length, 1)
  t.mock.timers.tick(16000)
  await tick()
  assert.equal(probes.length, 2)
  assert.deepEqual(calls, ['init'])
  probes[1].success(privacyReady)
  await login
  probes[0].success({ statusCode: 200, data: { status: 'UP' } })
  assert.equal(api.supportsErasure(), true)
  assert.deepEqual(calls, ['init', 'wx.login', 'POST /v1/sessions/wechat'])
})

test('立即登录时网关连续拒绝，服务启动后同一轮登录自动完成，微信码只提交一次', async t => {
  const { api, calls, device } = client(t)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  device.health = { statusCode: 503 }
  const app = openApp()
  const page = launch('page/me/index')
  page.signIn()
  chooseAgreements(page, 'terms', 'privacy')
  const login = page.allowLogin()
  await tick()
  const shared = api.login(true)
  assert.equal(page.data.accountConnecting, true)
  assert.equal(page.data.accountBusy, true)
  assert.deepEqual(calls, ['init', 'GET /health'])
  t.mock.timers.tick(999)
  await tick()
  assert.equal(calls.length, 2)
  for (const [ms, reply] of [[1, { statusCode: 500 }], [2000, { statusCode: 200, data: { code: 'SERVICE_NOT_READY' } }],
    [4000, { statusCode: 502 }]]) {
    device.health = reply
    t.mock.timers.tick(ms)
    await tick()
    assert.equal(calls.includes('wx.login'), false)
    assert.equal(page.data.accountError, '')
  }
  device.health = { statusCode: 200, data: JSON.stringify(privacyReady.data) }
  t.mock.timers.tick(5000)
  await Promise.all([login, shared])
  assert.deepEqual(calls, ['init', ...Array(5).fill('GET /health'), 'wx.login', 'POST /v1/sessions/wechat', 'GET /v1/me'])
  assert.equal(api.supportsErasure(), true)
  assert.equal(page.data.me.nickname, '青竹')
  assert.equal(page.data.accountConnecting, false)
  assert.equal(page.data.accountPanel, '')
  app.onHide()
  page.onUnload()
})

test('服务一直未就绪时检查有次数和时间上限，不转发响应内容或重试到后台', async t => {
  const { api, calls, device } = client(t)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  device.health = { statusCode: 200, data: { status: 'DOWN' } }
  const login = assert.rejects(api.login(true), err => {
    assert.equal(err.code, 'UNAVAILABLE')
    assert.match(err.message, /H503/)
    assert.doesNotMatch(err.message, /private/)
    return true
  })
  await tick()
  device.health = { statusCode: 503, data: { message: 'private' } }
  for (const ms of [1000, 2000, 4000, 5000, 7000, 9000]) {
    t.mock.timers.tick(ms)
    await tick()
  }
  await login
  t.mock.timers.tick(86400000)
  await tick()
  assert.deepEqual(calls, ['init', ...Array(7).fill('GET /health')])
  assert.equal(api.identity(), null)
  assert.equal(device.disk.size, 0)
})

test('启动信号和慢响应共用等待预算，最后一次检查不能拖过 32 秒', async t => {
  const { api, calls } = client(t)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const requests = []
  wx.cloud.callContainer = o => {
    requests.push(o)
    if (requests.length === 1) o.fail({ errMsg: 'callContainer:fail SERVICE_NOT_READY' })
  }
  const result = assert.rejects(api.login(true), { code: 'NETWORK' })
  await tick()
  t.mock.timers.tick(1000)
  await tick()
  assert.equal(requests[1].timeout, 15000)
  t.mock.timers.tick(16000)
  await tick()
  assert.equal(requests[2].timeout, 15000)
  t.mock.timers.tick(15000)
  await result
  requests[2].success(privacyReady)
  await tick()
  assert.equal(requests.length, 3)
  assert.deepEqual(calls, ['init'])
  assert.equal(api.identity(), null)
  assert.equal(api.supportsErasure(), false)
})

test('我的在自动恢复期间不会重复登录，暂时失败后重新连接沿用之前的同意', async t => {
  const first = client(t)
  first.device.health = privacyReady
  await first.api.login(true)
  const { api, device, calls } = client(t, {}, first.device.disk)
  let prompts = 0
  wx.requirePrivacyAuthorize = o => { prompts++; o.success({}) }
  let release
  device.health = new Promise(resolve => { release = resolve })
  openApp()
  const page = launch('page/me/index')
  assert.equal(page.data.restoring, true)
  page.signIn()
  await tick()
  release({ statusCode: 403, data: { message: 'private' } })
  await tick()
  assert.equal(page.data.restoring, false)
  assert.equal(page.data.accountPanel, '')
  assert.equal(api.ready(), true)
  assert.match(page.data.message, /H403/)
  assert.doesNotMatch(page.data.message, /private/)
  assert.deepEqual(calls, ['init', 'GET /health'])
  device.health = privacyReady
  await page.signIn()
  assert.equal(prompts, 0)
  assert.equal(page.data.accountPanel, '')
  assert.equal(page.data.message, '')
  assert.equal(page.data.me.nickname, '青竹')
  assert.equal(page.data.restoring, false)
  assert.deepEqual(calls.slice(2), ['GET /health', 'wx.login', 'POST /v1/sessions/wechat', 'GET /v1/me'])
  page.onUnload()
})

test('连接期间可取消、切后台和退出，晚到的就绪通知不能发起微信登录', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  for (const action of ['cancel', 'hide', 'logout', 'pending']) {
    const { api, device, calls } = client(t)
    let finish
    device.health = action === 'pending' ? new Promise(resolve => { finish = resolve }) : { statusCode: 503 }
    const app = openApp()
    const page = launch('page/me/index')
    page.signIn()
    chooseAgreements(page, 'terms', 'privacy')
    const login = page.allowLogin()
    await tick()
    assert.equal(page.data.accountConnecting, true)
    if (action === 'hide') app.onHide()
    else if (action === 'logout') await api.logout()
    else page.closeAccount()
    await login
    if (finish) finish(privacyReady)
    t.mock.timers.tick(40000)
    await tick()
    assert.deepEqual(calls, ['init', 'GET /health'], action)
    assert.equal(page.data.accountBusy, false)
    assert.equal(page.data.accountConnecting, false)
    if (action === 'pending' || action === 'cancel') {
      assert.equal(page.data.accountPanel, '')
      assert.equal(page.data.accountError, '')
      assert.equal(page.data.termsAccepted, false)
    }
    assert.equal(api.ready(), false)
    page.onUnload()
  }
})

test('预热返回前退出，旧结果不能恢复账号或影响新一轮登录', async t => {
  const { api, device, calls } = client(t)
  let finish
  device.health = new Promise(resolve => { finish = resolve })
  openApp()
  const login = api.login(true)
  await tick()
  await api.logout()
  finish(privacyReady)
  await assert.rejects(login, { code: 'ACCOUNT' })
  assert.equal(api.supportsErasure(), false)
  assert.equal(api.identity(), null)
  assert.deepEqual(calls, ['init', 'GET /health'])
  device.health = privacyReady
  await api.login(true)
  assert.equal(calls.filter(x => x === 'GET /health').length, 2)
})

test('未登录时赛事页、直达链接、草稿和快赛都停留在登录入口，拒绝登录可以继续本机记分', async t => {
  const { api, device, calls } = client(t)
  const token = 'T' + 'a'.repeat(22)
  for (const [method, path] of [['GET', 'cups'], ['GET', 'cities'], ['POST', 'cup'], ['POST', 'phone']]) {
    await assert.rejects(api.discover(method, '/discover/' + path), { code: 'CONSENT' })
  }
  const links = [{ scene: token }, { code: '012345' }, { id: 'a'.repeat(36), report: '1' },
    { mode: 'club' }, { mode: 'quick' }, { mode: 'draft' }, { quick: 'q-' + 'a'.repeat(36) }]
  for (const [route, query] of [['events', {}], ...links.map(q => ['tournament', q]), ['device', {}]]) {
    const page = launch('page/' + route + '/index', query)
    if (route === 'device') page.selectSource(tap({ value: 'quick' }))
    assert.equal(page.data.cupAccess, 'guest')
    assert.equal(page.data.accountPanel, '')
    if (route === 'events') {
      await page.refresh()
      page.sheet(tap({ panel: 'city' }))
      page.scan()
      page.create(tap({ mode: 'club' }))
      assert.equal(page.data.panel, '')
      assert.equal(page.data.hall.length, 0)
      assert.equal(page.data.adUnit, '')
      assert.equal(device.events.length, 0)
    } else if (route === 'tournament') {
      await page.retry()
      assert.equal(page.data.c, null)
      assert.deepEqual(page.data.form, {})
      assert.equal(page._timer, undefined)
      assert.ok(!JSON.stringify(page.data).includes(token))
    }
    page.signInCup()
    assert.equal(page.data.accountPanel, 'notice')
    assert.equal(page.data.termsAccepted, false)
    assert.equal(page.data.privacyAccepted, false)
    chooseAgreements(page, 'terms')
    await page.allowLogin()
    page.closeAccount()
    assert.equal(page.data.cupAccess, 'guest')
    assert.equal(page.data.accountPanel, '')
    page.cupHome()
    assert.deepEqual(device.events.at(-1), ['switchTab', '/page/home/index'])
    page.onUnload()
  }
  const offline = launch('page/room/index', { game: 'GENERIC' })
  offline.create()
  assert.equal(offline.data.room.local, true)
  offline.onUnload()
  assert.deepEqual(calls, [])
})

test('登录后恢复分享邀请，不用填昵称，所有赛事读取都带会话，退出清理页面', async t => {
  const { api, device } = client(t)
  const cup = { ...require('./cup-fixtures').example(), owner: false, me: 0 }
  device.health = privacyReady
  const reads = []
  const original = wx.cloud.callContainer
  wx.cloud.callContainer = async o => {
    if (o.path === '/health') return original(o)
    if (o.path === '/v1/sessions/wechat') {
      assert.deepEqual(o.data, { code: 'sample', noticeVersion: '2', resumeOnly: false })
      const reply = await original(o)
      reply.data.nickname = ''
      return reply
    }
    assert.equal(o.header.Authorization, 'Bearer test-session')
    reads.push([o.path, o.data])
    if (o.path === '/v1/discover/cup') return { statusCode: 200, data: cup }
    if (o.path === '/v1/sessions/current') return { statusCode: 204 }
    return { statusCode: 200, data: [] }
  }
  const page = launch('page/tournament/index', { scene: cup.scene })
  t.after(() => page.onUnload())
  page.signInCup()
  chooseAgreements(page, 'terms', 'privacy')
  await page.allowLogin()
  await tick()
  assert.deepEqual(reads, [['/v1/discover/cup', { invite: cup.scene }]])
  assert.equal(page.data.cupAccess, 'open')
  assert.equal(page.data.accountPanel, '')
  assert.equal(page.data.c.title, cup.title)
  assert.equal(api.identity().nickname, '')
  assert.ok(!JSON.stringify([...device.disk]).includes(cup.scene))
  await api.discover('GET', '/discover/cities')
  await api.discover('GET', '/discover/cups?city=')
  await api.discover('POST', '/discover/phone', { id: cup.id, purpose: 'preview' })
  assert.equal(reads.length, 4)
  page.onHide()
  await api.logout()
  page.onShow()
  assert.equal(page.data.cupAccess, 'guest')
  assert.equal(page.data.c, null)
  assert.equal(page.data.info, null)
  assert.equal(page._cup, null)
  assert.equal(page._scope, null)
})

test('历史同意只允许尝试恢复账号，隐私撤回或恢复失败时看不到赛事，离开后不能回填', async t => {
  const { api, device } = client(t)
  device.health = privacyReady
  await api.login(true)
  const saved = client(t, {}, new Map(device.disk))
  saved.device.health = privacyReady
  let release
  wx.getPrivacySetting = o => { release = o.success }
  const hall = launch('page/events/index')
  assert.equal(hall.data.cupAccess, 'checking')
  assert.equal(hall.data.hall.length, 0)
  assert.deepEqual(saved.calls, [])
  release({ needAuthorization: true })
  await tick()
  assert.equal(hall.data.cupAccess, 'guest')
  assert.equal(hall.data.accountPanel, '')
  assert.equal(hall._timer, undefined)
  assert.deepEqual(saved.calls, [])
  hall.onUnload()

  const next = client(t, {}, device.disk)
  next.device.health = { statusCode: 404 }
  const page = launch('page/tournament/index', { mode: 'quick' })
  await tick()
  assert.equal(page.data.cupAccess, 'retry')
  assert.deepEqual(page.data.form, {})
  next.device.health = new Promise(resolve => { release = resolve })
  const retry = page.signInCup()
  await tick()
  page.onHide()
  release(privacyReady)
  await retry
  assert.deepEqual(page.data.form, {})
  page.onShow()
  assert.equal(page.data.cupAccess, 'open')
  assert.equal(page.data.view, 'edit')
  page.onUnload()
  assert.equal(next.calls.filter(c => c === 'wx.login').length, 1)
})

test('我的、联机战绩、建房及入座都要求用户亲自选中两项，阅读、取消和退回不获取登录码', async t => {
  const { api, device, calls } = client(t)
  device.health = privacyReady
  let prompts = 0
  wx.requirePrivacyAuthorize = o => { prompts++; o.success({}) }
  wx.openPrivacyContract = o => o.success?.({})
  const scenarios = [
    ['me', {}, page => page.signIn()],
    ['history', {}, page => page.signIn()],
    ['insights', {}, page => page.signIn()],
    ['room', { game: 'MAHJONG', online: '0' }, page => page.create()],
    ['room', { online: '1', game: 'POKER' }, page => page.create()],
    ['room', { view: 'join' }, page => {
      page.enterCode({ detail: { value: '123456' } })
      page.join()
    }]
  ]
  for (const [route, query, open] of scenarios) {
    const page = launch('page/' + route + '/index', query)
    open(page)
    assert.equal(page.data.accountPanel, 'notice', route)
    assert.equal(page.data.termsAccepted, false)
    assert.equal(page.data.privacyAccepted, false)
    page.openTerms()
    assert.deepEqual(device.events.at(-1), ['navigateTo', '/page/privacy/index?view=terms'])
    const terms = launch('page/privacy/index', { view: 'terms' })
    assert.equal(terms.data.navTitle, '用户服务协议')
    assert.equal(terms.data.signedIn, false)
    terms.back()
    page.openPrivacy()
    page.dataCenter()
    page.onShow()
    assert.equal(page.data.termsAccepted, false)
    assert.equal(page.data.privacyAccepted, false)
    await page.allowLogin()
    for (const selection of [['terms'], ['privacy'], ['terms', 'privacy'], ['terms'], []]) {
      chooseAgreements(page, ...selection)
      if (selection.length < 2) await page.allowLogin()
      assert.deepEqual(calls, [])
      assert.equal(prompts, 0)
    }
    chooseAgreements(page, 'terms', 'privacy')
    page.closeAccount()
    assert.equal(page._accountNext, null)
    assert.equal(page.data.accountPanel, '')
    if (route === 'history' || route === 'insights') {
      assert.equal(page.data.signedIn, false)
      page.local()
      assert.deepEqual(device.events.at(-1), ['navigateTo', '/page/device/index'])
    }
    await page.allowLogin()
    open(page)
    assert.equal(page.data.termsAccepted, false)
    assert.equal(page.data.privacyAccepted, false)
    page.closeAccount()
    page.onUnload()
  }
  assert.equal(prompts, 0)
  assert.deepEqual(calls, [])
  assert.equal(api.ready(), false)
  assert.equal(api.identity(), null)
  const local = launch('page/room/index', { game: 'GENERIC' })
  local.create()
  assert.equal(local.data.room.local, true)
  assert.equal(local.data.screen, 'table')
  assert.equal(local.data.accountPanel, '')
  assert.deepEqual(calls, [])
  assert.equal([...device.disk.keys()].some(k => k.startsWith('zmp.v3.agreements.')), false)
  local.onUnload()
})

test('联机建房断网不转本机，核实原房间后才记住开桌参数', async t => {
  const { api, device } = client(t)
  device.health = privacyReady
  await api.login(true)
  const call = wx.cloud.callContainer
  for (const game of ['MAHJONG', 'POKER']) {
    const page = launch('page/room/index', { game, online: '0' })
    const savedKey = 'zmp.v3.room.settings.' + game
    if (game === 'MAHJONG') page.selectVariant('qiao')
    else page.adjust(tap({ cmd: 'capacity', value: 5 }))
    const ids = []
    let watching = ''
    page.watch = id => { watching = id }
    wx.cloud.callContainer = o => {
      if (o.path !== '/v1/rooms') return call(o)
      assert.deepEqual(o.data, page.data.setup)
      assert.equal(o.data.style, 'SELF')
      assert.equal(o.data.capacity, game === 'POKER' ? 5 : 4)
      ids.push(o.header['Idempotency-Key'])
      if (ids.length === 1) return o.fail({})
      return o.success({ statusCode: 200, data: { roomId: 'created' } })
    }
    await page.create()
    await tick()
    assert.equal(page.data.unresolved, true)
    assert.equal(page.data.room, null)
    assert.equal(device.disk.has('zmp.v3.local.active'), false)
    assert.equal(device.disk.has(savedKey), false)
    await page.create()
    assert.equal(ids.length, 1)
    await page.recover()
    assert.equal(watching, 'created')
    assert.equal(ids.length, 2)
    assert.equal(ids[0], ids[1])
    assert.equal(api.pending(), null)
    const { variant, style, capacity, options } = page.data.setup
    assert.deepEqual(device.disk.get(savedKey), { variant, style, capacity, options })
    page.onUnload()
  }
})

test('旧版已同意标记不会触发新版静默登录，主动选择后可恢复账号和原本机记录', async t => {
  const disk = new Map([
    ['zmp.v3.agreements.1.2.test-env.test-service', true],
    ['zmp.v3.notice.1.test-env.test-service', true],
    ['zmp.v3.notice.2.test-env.test-service', true],
    ['black8.v1.history', ['local']]
  ])
  const { api, device, calls } = client(t, {}, disk)
  device.health = privacyReady
  let prompts = 0
  let finishAuthorization
  wx.requirePrivacyAuthorize = o => { prompts++; finishAuthorization = o.success }
  launch('page/home/index')
  const page = launch('page/me/index')
  assert.equal(api.ready(), false)
  await assert.rejects(api.login(), { code: 'CONSENT' })
  page.signIn()
  chooseAgreements(page, 'terms', 'privacy')
  assert.equal(prompts, 0)
  const pendingLogin = page.allowLogin()
  await page.allowLogin()
  assert.equal(prompts, 1)
  assert.equal(page.data.accountBusy, true)
  assert.equal(api.ready(), false)
  assert.deepEqual(calls, [])
  finishAuthorization({})
  await pendingLogin
  assert.equal(page.data.me.nickname, '青竹')
  assert.equal(page.data.termsAccepted, false)
  assert.equal(page.data.privacyAccepted, false)
  assert.deepEqual(calls, ['init', 'GET /health', 'wx.login', 'POST /v1/sessions/wechat', 'GET /v1/me'])
  assert.equal(client(t, {}, disk).api.ready(), true)
  assert.deepEqual(disk.get('black8.v1.history'), ['local'])
})

test('微信授权接口缺失或恢复时未明确返回授权状态，保持本机可用，停止联机请求', async t => {
  const { api, device, calls } = client(t)
  device.health = privacyReady
  const page = launch('page/me/index')
  page.signIn()
  chooseAgreements(page, 'terms', 'privacy')
  delete wx.requirePrivacyAuthorize
  await page.allowLogin()
  assert.match(page.data.accountError, /更新微信/)
  assert.equal(page.data.termsAccepted, false)
  assert.equal(page.data.privacyAccepted, false)
  assert.deepEqual(calls, [])
  assert.equal(api.ready(), false)
  wx.requirePrivacyAuthorize = o => o.success({})
  chooseAgreements(page, 'terms', 'privacy')
  await page.allowLogin()
  const before = calls.slice()
  wx.getPrivacySetting = o => o.success({})
  api.onBackground()
  await assert.rejects(api.profile(), { code: 'CONSENT' })
  assert.deepEqual(calls, before)
  assert.equal(api.ready(), false)
})

test('隐私指引未登录也能查看，微信不支持时回到本地说明，拒绝授权不请求云端', async t => {
  const { api, calls, device } = client(t)
  const me = launch('page/me/index')
  me.signIn()
  let opened = 0
  wx.openPrivacyContract = options => { opened++; options.fail() }
  me.openPrivacy()
  assert.deepEqual(device.events.at(-1), ['navigateTo', '/page/privacy/index'])
  const policy = launch('page/privacy/index')
  assert.equal(policy.data.signedIn, false)
  policy.confirmErase(tap({ scope: 'ACCOUNT' }))
  policy.openPrivacy()
  assert.equal(opened, 2)
  assert.equal(device.events.at(-1)[0], 'modal')
  delete wx.openPrivacyContract
  me.openPrivacy()
  assert.deepEqual(device.events.at(-1), ['navigateTo', '/page/privacy/index'])
  wx.requirePrivacyAuthorize = options => options.fail()
  chooseAgreements(me, 'terms', 'privacy')
  await me.allowLogin()
  assert.match(me.data.accountError, /本机记分/)
  assert.equal(me.data.termsAccepted, false)
  assert.equal(me.data.privacyAccepted, false)
  assert.equal(api.ready(), false)
  assert.deepEqual(calls, [])
  me.closeAccount()
  assert.equal(me.data.accountPanel, '')
})

test('同意后才登录，重新进入时若微信要求重新授权则停止自动同步，不在首页弹窗', async t => {
  const { api, calls, device } = client(t)
  device.health = privacyReady
  let prompts = 0
  wx.requirePrivacyAuthorize = o => { prompts++; o.success({}) }
  await api.login(true)
  const before = calls.slice()
  api.onBackground()
  wx.getPrivacySetting = o => o.success({ needAuthorization: true })
  await assert.rejects(api.profile(), { code: 'CONSENT' })
  assert.equal(api.ready(), false)
  assert.equal(api.identity(), null)
  assert.equal(prompts, 1)
  assert.deepEqual(calls, before)
})

test('同意记录不能在别的设备注销后自动重建账号，旧服务只接受原版登录字段', async t => {
  const { api, device } = client(t)
  device.health = privacyReady
  const original = wx.cloud.callContainer
  wx.cloud.callContainer = options => {
    if (options.path === '/v1/sessions/wechat') {
      assert.deepEqual(options.data, { code: 'sample', noticeVersion: '2', resumeOnly: false })
    }
    return original(options)
  }
  await api.login(true)
  const next = client(t, {}, device.disk)
  next.device.health = privacyReady
  const again = wx.cloud.callContainer
  wx.cloud.callContainer = async options => {
    if (options.path === '/v1/sessions/wechat') {
      assert.equal(options.data.resumeOnly, true)
      return { statusCode: 409, data: { code: 'ACCOUNT_GONE' } }
    }
    return again(options)
  }
  await assert.rejects(next.api.login(), { code: 'ACCOUNT_GONE' })
  assert.equal(next.api.ready(), false)
  const old = client(t)
  old.device.health = { statusCode: 200, data: { status: 'UP' } }
  const legacy = wx.cloud.callContainer
  wx.cloud.callContainer = options => {
    if (options.path === '/v1/sessions/wechat') assert.deepEqual(options.data, { code: 'sample', noticeVersion: '1' })
    return legacy(options)
  }
  await old.api.login(true)
  assert.equal(launch('page/privacy/index').data.legacy, true)
  await assert.rejects(old.api.erase('ACCOUNT', 'test-user'), { code: 'UNAVAILABLE' })
})

test('清除和注销须本人确认，用新微信码，禁止重复提交，保留本机记录', async t => {
  const { api, device } = client(t)
  device.health = privacyReady
  await api.login(true)
  const pending = 'zmp.v3.pending.test-user'
  device.disk.set(pending, { id: 'previous' })
  device.disk.set('black8.v1.history', ['local'])
  const policy = launch('page/privacy/index')
  const requests = []
  wx.login = o => o.success({ code: 'fresh-' + requests.length })
  wx.cloud.callContainer = async o => {
    assert.equal(o.path, '/v1/me/erase')
    assert.equal(o.header.Authorization, 'Bearer test-session')
    requests.push(o.data)
    return { statusCode: 200, data: { scope: o.data.scope } }
  }
  const action = scope => policy.confirmErase(tap({ scope }))
  wx.confirmed = false
  action('ACCOUNT')
  action('OTHER')
  assert.equal(requests.length, 0)
  await assert.rejects(api.erase('ACCOUNT', 'not-this-person'), { code: 'ACCOUNT' })
  wx.confirmed = true
  action('HISTORY')
  action('ACCOUNT')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests, [{ scope: 'HISTORY', code: 'fresh-0' }])
  assert.equal(policy.data.signedIn, true)
  assert.ok(device.disk.get(pending))
  action('ACCOUNT')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests[1], { scope: 'ACCOUNT', code: 'fresh-1' })
  assert.equal(policy.data.signedIn, false)
  assert.match(policy.data.done, /已注销/)
  assert.equal(api.ready(), false)
  assert.ok(!device.disk.get(pending))
  assert.deepEqual(device.disk.get('black8.v1.history'), ['local'])
})

test('房间未结束时提示回桌，注销响应丢失时不重试、不误报成功', async t => {
  const { api, device } = client(t)
  device.health = privacyReady
  await api.login(true)
  let attempts = 0
  wx.cloud.callContainer = async () => {
    if (++attempts === 1) return { statusCode: 409, data: { code: 'ACTIVE', message: '请先结束' } }
    throw new Error('lost')
  }
  const policy = launch('page/privacy/index')
  await policy.erase('ACCOUNT', 'test-user')
  assert.equal(policy.data.active, true)
  assert.equal(api.ready(), true)
  await policy.erase('ACCOUNT', 'test-user')
  assert.equal(policy.data.done, '')
  assert.match(policy.data.error, /未能确认/)
  assert.equal(api.ready(), false)
  assert.equal(attempts, 2)
})

test('首次联机先同意，云端 404 或返回示例页面时不获取登录码，服务恢复后可重试', async t => {
  const { api, device, calls } = client(t)
  const page = launch('page/me/index')
  page.signIn()
  assert.equal(page.data.accountPanel, 'notice')
  assert.deepEqual(calls, [])
  chooseAgreements(page, 'terms', 'privacy')
  for (const reply of [{ statusCode: 404, data: { error: 'Not Found' } },
    { statusCode: 200, data: '<html>demo</html>' }, { statusCode: 403, data: { message: 'private' } }]) {
    device.health = reply
    await page.allowLogin()
    assert.match(page.data.accountError, /本机记分/)
    assert.equal(api.ready(), false)
    assert.equal(calls.includes('wx.login'), false)
  }
  device.health = { statusCode: 200, data: { status: 'UP' } }
  await page.allowLogin()
  assert.equal(page.data.me.nickname, '青竹')
  assert.equal(page.data.accountPanel, '')
  assert.deepEqual(calls, ['init', 'GET /health', 'GET /health', 'GET /health', 'GET /health',
    'wx.login', 'POST /v1/sessions/wechat', 'GET /v1/me'])
  page.onUnload()
})

test('并发登录共用一次云端检查，切换云环境或本机模拟器不会复用登录同意记录', async t => {
  const { api, device, calls } = client(t)
  device.health = { statusCode: 200, data: { status: 'UP' } }
  await Promise.all([api.login(true), api.login(true)])
  await api.profile()
  assert.deepEqual(calls, ['init', 'GET /health', 'wx.login', 'POST /v1/sessions/wechat', 'GET /v1/me'])
  assert.equal(client(t, {}, device.disk).api.ready(), true)
  assert.equal(client(t, { env: 'other-env' }, device.disk).api.ready(), false)
  assert.equal(client(t, { service: 'other-service' }, device.disk).api.ready(), false)
  const local = client(t, { local: true }, device.disk)
  wx.getAccountInfoSync = () => ({ miniProgram: { envVersion: 'develop' } })
  wx.getDeviceInfo = () => ({ platform: 'devtools' })
  assert.equal(local.api.enabled(), true)
  assert.equal(local.api.ready(), false)
  wx.getDeviceInfo = () => ({ platform: 'ios' })
  assert.equal(local.api.enabled(), false)
  await assert.rejects(local.api.login(true), { code: 'CONFIG' })
  assert.deepEqual(local.calls, [])
})

test('健康检查成功但微信换码返回 503 时不重复提交，不存会话，手动重试后进入昵称页', async t => {
  const { api, device, calls } = client(t)
  device.health = { statusCode: 200, data: { status: 'UP' } }
  const original = wx.cloud.callContainer
  let attempts = 0
  wx.cloud.callContainer = options => {
    if (options.path === '/v1/sessions/wechat' && ++attempts === 1) {
      return Promise.resolve({ statusCode: 503, data: { code: 'WECHAT', message: '微信登录暂不可用，请稍后再试' } })
    }
    if (options.path === '/v1/me') {
      return Promise.resolve({ statusCode: 200, data: { accountScope: 'test-user', nickname: '' } })
    }
    return original(options)
  }
  const page = launch('page/me/index')
  page.signIn()
  chooseAgreements(page, 'terms', 'privacy')
  await page.allowLogin()
  assert.equal(attempts, 1)
  assert.equal(api.ready(), false)
  assert.equal(api.identity(), null)
  assert.equal(page.data.accountBusy, false)
  assert.equal(page.data.accountPanel, 'notice')
  assert.match(page.data.accountError, /微信登录暂不可用/)
  await page.allowLogin()
  assert.equal(page.data.accountPanel, 'name')
  assert.equal(page.data.accountError, '')
  assert.equal(calls.filter(x => x === 'wx.login').length, 2)
  page.closeAccount()
  assert.equal(page.data.me.nickname, '')
  assert.equal(launch('page/privacy/index').data.signedIn, true)
  page.onUnload()
})

test('失效的微信码只换新一次，昵称校验不重登也不重放旧码', async t => {
  const { api, device } = client(t)
  device.health = { statusCode: 200, data: { status: 'UP' } }
  let issued = 0
  wx.login = options => options.success({ code: 'once-' + ++issued })
  const original = wx.cloud.callContainer
  const submitted = []
  const expired = { statusCode: 401, data: { code: 'WECHAT_CODE', message: '凭证已失效' } }
  wx.cloud.callContainer = async options => {
    if (options.path === '/health') return original(options)
    submitted.push([options.method, options.data.code])
    if (submitted.length === 2) {
      return { statusCode: 200, data: {
        token: 'current', accountScope: 'test-user', nickname: '青竹', expiresAt: Date.now() + 60000
      } }
    }
    if (options.method === 'PUT') assert.equal(options.header.Authorization, 'Bearer current')
    return expired
  }
  await Promise.all([api.login(true), api.login(true)])
  await assert.rejects(api.rename('春笋'), { code: 'WECHAT_CODE' })
  assert.deepEqual(submitted, [['POST', 'once-1'], ['POST', 'once-2'], ['PUT', 'once-3'], ['PUT', 'once-4']])
  assert.deepEqual(api.identity(), { accountScope: 'test-user', nickname: '青竹' })
})

test('微信返回凭证已失效期间退出，不会再换码或恢复登录', async t => {
  const { api, device, calls } = client(t)
  device.health = { statusCode: 200, data: { status: 'UP' } }
  const original = wx.cloud.callContainer
  wx.cloud.callContainer = async options => {
    if (options.path === '/health') return original(options)
    await api.logout()
    return { statusCode: 401, data: { code: 'WECHAT_CODE' } }
  }
  await assert.rejects(api.login(true), { code: 'ACCOUNT' })
  assert.equal(api.ready(), false)
  assert.equal(calls.filter(x => x === 'wx.login').length, 1)
})

test('只改昵称不传头像，保存小图和移除使用不同参数，换账号不会提交此前选图', async t => {
  const { api, device } = client(t)
  device.health = { statusCode: 200, data: { status: 'UP' } }
  await api.login(true)
  const requests = []
  const image = '/9j/QUJDRA=='
  let issued = 0
  wx.login = o => o.success({ code: 'fresh-' + ++issued })
  wx.cloud.callContainer = async options => {
    assert.equal(options.path, '/v1/me')
    assert.equal(options.method, 'PUT')
    assert.equal(options.header.Authorization, 'Bearer test-session')
    requests.push(options.data)
    return { statusCode: 200, data: { accountScope: 'test-user', nickname: options.data.nickname } }
  }
  await api.rename(' 青竹 ', image, 'test-user')
  await api.rename('青松', undefined, 'test-user')
  await api.rename('青松', '', 'test-user')
  await assert.rejects(api.rename('旧昵称', image, 'other-user'), { code: 'ACCOUNT' })
  assert.deepEqual(requests, [
    { nickname: '青竹', code: 'fresh-1', avatar: image },
    { nickname: '青松', code: 'fresh-2' },
    { nickname: '青松', code: 'fresh-3', avatar: '' }
  ])
  assert.equal(issued, 3)
  assert.deepEqual(api.identity(), { accountScope: 'test-user', nickname: '青松' })
  assert.equal(JSON.stringify([...device.disk]).includes(image), false)
})
