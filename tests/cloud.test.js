const test = require('node:test')
const assert = require('node:assert/strict')
const { launch, mockDevice, restart } = require('./helpers')

function client(t, overrides = {}, disk) {
  restart()
  t.after(restart)
  const device = mockDevice(disk)
  const config = require('../miniprogram/lib/cloud-config')
  Object.assign(config, { env: 'test-env', service: 'test-service', local: false }, overrides)
  const calls = []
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

test('首次联机先同意，云端 404 或返回示例页面时不获取登录码，服务恢复后可重试', async t => {
  const { api, device, calls } = client(t)
  const page = launch('page/me/index')
  page.signIn()
  assert.equal(page.data.accountPanel, 'notice')
  assert.deepEqual(calls, [])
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
