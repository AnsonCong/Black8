const test = require('node:test')
const assert = require('node:assert/strict')
const { launch, mockDevice, tap } = require('./helpers')
const api = require('../miniprogram/lib/online')
const invite = require('../miniprogram/lib/invite')
const variants = require('../miniprogram/lib/variants')

const scene = 'abcde12345abcde12345_-'
const encoded = scene.replace('_-', '%5F%2D')
const route = 'page/room/index'
const uri = '/' + route + '?scene=' + scene

function lobby(envVersion = 'develop') {
  mockDevice()
  wx.getAccountInfoSync = () => ({ miniProgram: { envVersion } })
  const page = launch(route, { online: '1', game: 'POKER' })
  const room = {
    ...variants.setup('POKER', 'manual', true), roomId: 'table', revision: 1,
    state: 'WAITING', hostSeat: 1, mySeat: 1, handNo: 0, applications: [],
    seats: [{ seat: 1, nickname: '甲', score: 0 }],
    invite: { scene, code: '012345', expiresAt: Date.now() + 60000 }
  }
  page.accept(room, true)
  return { page, room }
}

test('房间二维码识别专用前缀，小程序码只接受本应用的房间页和唯一的合法邀请', () => {
  assert.equal(invite.readScan({ result: 'ZMP1:' + scene }), scene)
  assert.equal(invite.readScan({ path: uri }), scene)
  assert.equal(invite.readScan({ path: route + '?scancode_time=1&scene=' + encoded }), scene)
  for (const input of [
    null, {}, { result: '012345' }, { result: scene }, { result: 'ZMP1:' + scene + 'a' },
    { result: 'https://example.org' + uri }, { result: 'ZMP1:%XX' },
    { path: 'page/me/index?scene=' + scene }, { path: uri + '&scene=' + scene },
    { path: 'https://example.org' + uri }, { path: uri + '%26' }, { path: uri + '?next=1' },
    { path: 'other', result: 'ZMP1:' + scene }, { path: '/page/room/index?scene=%00' }
  ]) assert.equal(invite.readScan(input), '')
  assert.throws(() => invite.roomCode('invalid'))
})

test('首页扫码只打开邀请确认页，用户主动申请后才触发登录，可改用六位号', () => {
  const { events } = mockDevice()
  const home = launch('page/home/index')
  let scan
  let times = 0
  wx.scanCode = options => { scan = options; times++ }
  home.scanInvite()
  home.scanInvite()
  assert.equal(times, 1)
  assert.deepEqual(scan.scanType, ['qrCode', 'wxCode'])
  scan.success({ result: 'ZMP1:' + scene })
  assert.deepEqual(events.at(-1), ['navigateTo', uri])
  const page = launch(route, { scene: encoded })
  assert.equal(page.data.screen, 'join')
  assert.equal(page.data.scene, scene)
  assert.equal(page.data.accountPanel, '')
  page.join()
  assert.equal(page.data.accountPanel, 'notice')
  page.closeAccount()
  page.changeCode()
  page.enterCode({ detail: { value: '012345' } })
  page.scanInvite()
  scan.fail({ errMsg: 'scanCode:fail cancel' })
  assert.equal(page.data.code, '012345')
  assert.equal(events.some(([type]) => type === 'toast'), false)
  page.scanInvite()
  scan.success({ path: uri })
  assert.equal(page.data.scene, scene)
  assert.equal(page.data.code, '')
  page.onUnload()
})

test('非房间码、设备不支持、相机被拒和离开后的回调不会打开新页面或提交申请', () => {
  const { events } = mockDevice()
  const home = launch('page/home/index')
  home.scanInvite()
  wx.scanCode = options => options.fail({ errMsg: 'scanCode:fail auth deny' })
  home.scanInvite()
  wx.scanCode = options => options.success({ result: 'unrelated' })
  home.scanInvite()
  let late
  wx.scanCode = options => { late = options.success }
  home.scanInvite()
  home.onUnload()
  late({ path: uri })
  assert.equal(events.filter(([event]) => event === 'toast').length, 3)
  assert.equal(events.some(([event]) => event === 'navigateTo'), false)
  const page = launch(route, { scene: '%bad' })
  assert.equal(page.data.scene, '')
  assert.equal(page.data.screen, 'join')
  page.onUnload()
})

test('开发版和体验版本机出码，换码、开局、移交房主后原图立即消失', async t => {
  const remote = t.mock.method(api, 'call', async () => ({}))
  for (const version of ['develop', 'trial']) {
    const { page, room } = lobby(version)
    await page.showCode()
    const first = page.data.qr
    assert.equal(first.kind, 'room')
    assert.match(first.src, /^data:image\/gif;base64,R0lGOD/)
    const next = { ...room, revision: 2, invite: { ...room.invite, scene: 'z'.repeat(22) } }
    page.accept(next, false)
    assert.equal(page.data.qr, null)
    await page.showCode()
    assert.notEqual(page.data.qr.src, first.src)
    page.accept({ ...next, revision: 3, hostSeat: 2 }, true)
    assert.equal(page.data.qr, null)
    await page.showCode()
    assert.equal(page.data.qr, null)
    page.accept({ ...room, revision: 4, state: 'PLAYING', handNo: 1 }, true)
    await page.showCode()
    assert.equal(page.data.qr, null)
    page.onUnload()
  }
  assert.equal(remote.mock.callCount(), 0)
})

test('正式版按当前邀请复用小程序码，图片无法加载时回退到房间二维码', async t => {
  const { page, room } = lobby('release')
  const remote = t.mock.method(api, 'call', async (method, path) => {
    assert.equal(method, 'POST')
    assert.equal(path, '/rooms/table/mini-code')
    return { image: '/9j/AA==', expiresAt: room.invite.expiresAt }
  })
  await page.showCode()
  assert.equal(page.data.qr.kind, 'mini')
  assert.match(page.data.qr.src, /^data:image\/jpeg;base64,/)
  await page.showCode()
  assert.equal(page.data.qr, null)
  await page.showCode()
  assert.equal(remote.mock.callCount(), 1)
  page.codeError(tap({ kind: 'mini' }))
  assert.equal(page.data.qr.kind, 'room')
  page.codeError(tap({ kind: 'room' }))
  assert.equal(page.data.qr, null)
  page.onUnload()
})

test('制码网络故障可用本地码，服务端告知邀请或房主权限失效时停止出码和分享', async t => {
  let code
  t.mock.method(api, 'call', async () => { throw Object.assign(new Error(), { code }) })
  for (code of ['NETWORK', 'INVITE', 'STALE', 'DENIED', 'ACCOUNT']) {
    const { page } = lobby('release')
    await page.showCode()
    if (code === 'NETWORK') assert.equal(page.data.qr.kind, 'room')
    else {
      assert.equal(page.data.qr, null)
      assert.equal(page.data.table.inviteValid, false)
      assert.equal(page.onShareAppMessage().path, '/page/home/index')
      page.useRoomCode()
      assert.equal(page.data.qr, null)
    }
    page.onUnload()
  }
})

test('小程序码接口失败、过期或房主手动切换时均不覆盖当前邀请', async t => {
  let reply
  t.mock.method(api, 'call', () => new Promise(resolve => { reply = resolve }))
  for (const change of ['fallback', 'hide', 'rotate', 'expire', 'error', 'unload']) {
    const { page, room } = lobby('release')
    const pending = page.showCode()
    assert.equal(page.data.qr.kind, 'loading')
    if (change === 'fallback') page.useRoomCode()
    if (change === 'hide') await page.showCode()
    if (change === 'unload') page.onUnload()
    if (change === 'rotate' || change === 'expire') {
      const next = { ...room.invite, ...(change === 'expire' ? { expiresAt: 1 } : { scene: 'w'.repeat(22) }) }
      page.accept({ ...room, revision: 2, invite: next }, false)
    }
    reply(change === 'error' ? {} : { image: '/9j/AA==', expiresAt: room.invite.expiresAt })
    await pending
    if (change === 'unload') assert.equal(page.data.qr.kind, 'loading')
    else if (change === 'fallback' || change === 'error') assert.equal(page.data.qr.kind, 'room')
    else assert.equal(page.data.qr, null)
    page.onUnload()
  }
})
