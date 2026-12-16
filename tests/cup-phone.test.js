const test = require('node:test')
const assert = require('node:assert/strict')
const { mockDevice, launch, restart, tap } = require('./helpers')
const { example } = require('./cup-fixtures')

const preview = { maskedPhone: '021****1234', dialTicket: 'test-ticket' }
const digits = '02155551234'
const response = body => body.purpose === 'preview' ? preview : { phone: digits }

async function setup(t, reply = response, cup = example()) {
  restart()
  const device = mockDevice()
  const api = require('./cup-fixtures').signedIn(t)
  const requests = []
  const calls = []
  const patches = []
  t.mock.method(api, 'discover', async (method, path, body) => {
    if (path === '/discover/cup') return cup
    requests.push({ method, path, body })
    return reply(body)
  })
  wx.makePhoneCall = options => { calls.push(options.phoneNumber); options.complete() }
  const page = launch('page/tournament/index', { id: cup.id })
  t.after(() => { if (!page._unloaded) page.onUnload() })
  await new Promise(resolve => setImmediate(resolve))
  const render = page.setData.bind(page)
  page.setData = (patch, cb) => { patches.push(structuredClone(patch)); render(patch, cb) }
  function safe() {
    assert.doesNotMatch(JSON.stringify([patches, page.data, device.events, ...device.disk.values()]),
      /02155551234|13800138000|test-ticket|dialTicket/)
  }
  return { page, requests, calls, safe, device }
}

test('咨询弹窗只接收掩码，重复点击仅发起一次真实号码请求', async t => {
  const { page, requests, calls, safe } = await setup(t)
  await Promise.all([page.requestPhone(tap({})), page.requestPhone(tap({}))])
  const base = { id: page._id, player: 0 }
  assert.deepEqual(requests, [{ method: 'POST', path: '/discover/phone', body: { ...base, purpose: 'preview' } }])
  assert.equal(page.data.maskedPhone, preview.maskedPhone)
  assert.deepEqual(calls, [])
  await Promise.all([page.dial(), page.dial()])
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1].body, { ...base, purpose: 'dial', dialTicket: preview.dialTicket })
  assert.deepEqual(calls, [digits])
  page.close()
  await page.dial()
  assert.equal(page.data.maskedPhone, '')
  assert.equal(page._phoneRequest, null)
  assert.equal(requests.length, 2)
  safe()
})

test('主办方仅可联系已授权选手，其他访客不会发起选手号码查询', async t => {
  const { page, requests, calls, safe } = await setup(t, body =>
    body.purpose === 'preview' ? { ...preview, maskedPhone: '138****8000' } : { phone: '13800138000' })
  page.openSheet(tap({ panel: 'person', no: 2 }))
  await page.requestPhone(tap({ no: 2 }))
  await page.requestPhone(tap({ no: 1 }))
  page.openSheet(tap({ panel: 'person', no: 1 }))
  page.setData({ 'c.owner': false })
  await page.requestPhone(tap({ no: 1 }))
  assert.equal(requests.length, 0)
  page.setData({ 'c.owner': true })
  await page.requestPhone(tap({ no: 1 }))
  assert.equal(page.data.maskedPhone, '138****8000')
  await page.dial()
  assert.deepEqual(requests.map(r => r.body.player), [1, 1])
  assert.deepEqual(calls, ['13800138000'])
  safe()
})

test('明文误作预览、凭证缺失、掩码不符与非正常拨号字符串均不展示不拨号', async t => {
  let result
  const { page, calls, safe } = await setup(t, () => result)
  for (result of [{ phone: digits }, { ...preview, maskedPhone: digits }, { maskedPhone: preview.maskedPhone }]) {
    await page.requestPhone(tap({}))
    assert.equal(page.data.panel, '')
    await page.dial()
  }
  for (const phone of ['02155551235', '021****1234', '02155551234#', null]) {
    result = preview
    await page.requestPhone(tap({}))
    result = { phone }
    await page.dial()
    assert.equal(page.data.maskedPhone, '')
  }
  assert.deepEqual(calls, [])
  safe()
})

for (const action of ['close', 'onHide', 'onUnload', 'clearPrivate']) {
  test(action + ' 后不处理迟到的预览和拨号响应', async t => {
    for (const step of ['preview', 'dial']) {
      const pending = Promise.withResolvers()
      const { page, calls, safe } = await setup(t, body => body.purpose === step ? pending.promise : response(body))
      let request = page.requestPhone(tap({}))
      if (step === 'dial') { await request; request = page.dial() }
      page[action]()
      pending.resolve(response({ purpose: step }))
      await request
      assert.deepEqual(calls, [])
      assert.equal(page._phoneRequest, null)
      if (!page._unloaded) {
        assert.equal(page.data.maskedPhone, '')
        assert.equal(page.data.checking, false)
      }
      safe()
    }
  })
}

test('网络失败可重试，系统取消不报错，换号或撤回后销毁凭证', async t => {
  let failure = 'NETWORK'
  const { page, calls, device, safe } = await setup(t, body => {
    if (failure && body.purpose === 'dial') throw Object.assign(new Error(digits), { code: failure })
    return response(body)
  })
  await page.requestPhone(tap({}))
  await page.dial()
  assert.equal(page.data.checking, false)
  assert.match(page.data.error, /重新拨打/)
  failure = ''
  const count = device.events.length
  wx.makePhoneCall = o => { o.fail({ errMsg: 'makePhoneCall:fail cancel' }); o.complete() }
  await page.dial()
  assert.equal(device.events.length, count)
  assert.equal(page.data.error, '')
  for (failure of ['CONTACT_CHANGED', 'NOT_FOUND', 'DENIED', 'ACCOUNT']) {
    if (!page.data.panel) await page.requestPhone(tap({}))
    await page.dial()
    assert.equal(page._phoneRequest, null)
    assert.equal(page.data.maskedPhone, '')
  }
  assert.deepEqual(calls, [])
  safe()
})
