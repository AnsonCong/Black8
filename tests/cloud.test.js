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
  const local = launch('page/room/index', { game: 'POKER' })
  local.create()
  assert.equal(local.data.room.local, true)
  assert.equal(local.data.screen, 'table')
  assert.equal(local.data.accountPanel, '')
  assert.deepEqual(calls, [])
  assert.equal([...device.disk.keys()].some(k => k.startsWith('zmp.v3.agreements.')), false)
  local.onUnload()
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
  api.recheckPrivacy()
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
  api.recheckPrivacy()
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
    { statusCode: 200, data: '<html>demo</html>' }, { statusCode: 200, data: { status: 'DOWN' } }]) {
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
