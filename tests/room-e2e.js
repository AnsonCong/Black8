// No Tencent calls. Isolated mini-program JS contexts share an actual Java service on loopback.
// Requires Node >=22.4, JDK 21+ and the packaged Java service in BLACK8_BACKEND_DIR or server/.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { root, tap, chooseAgreements } = require('./helpers')
const { labels } = require('../miniprogram/lib/variants')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const clone = value => structuredClone(value)
const devices = []
let address = ''

async function until(condition, label, timeout = 8000) {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('超时 ' + label + ' ' +
      JSON.stringify(devices.slice(-8).map(d => [d.page.data.screen, d.page.data.connection, d.page.data.room?.seq, d.tips.slice(-2)])))
    await delay(35)
  }
}

function createDevice(view = 'join') {
  const index = devices.length
  const files = new Map()
  const storage = new Map()
  const tips = []
  const test = { tips, calls: [], drop: false, writes: 0, roomCreates: 0, notices: 0, healthChecks: 0 }
  const name = 'player' + index
  const local = index % 2 === 0
  async function request(o) {
    const url = o.url || address + o.path
    if (url === address + '/v1/rooms' && o.method === 'POST') test.roomCreates++
    if (!o.url) {
      assert.equal(o.config.env, 'sim')
      assert.equal(o.header['X-WX-SERVICE'], 'score')
    }
    if (url === address + '/health') {
      assert.equal(local, false)
      assert.equal(o.method, 'GET')
      assert.equal(o.header.Authorization, undefined)
      assert.equal(o.data, undefined)
      test.healthChecks++
    } else {
      assert.ok(url.startsWith(address + '/v1/'))
      if (url.startsWith(address + '/v1/discover/')) assert.ok(o.header.Authorization?.startsWith('Bearer '))
    }
    try {
      const res = await fetch(url, { method: o.method, headers: o.header,
        body: o.data !== undefined ? JSON.stringify(o.data) : undefined })
      const json = await res.text()
      if (url.endsWith('/actions') && test.loseReceipt && res.status === 200) {
        test.loseReceipt = false
        return o.fail({})
      }
      if (url.endsWith('/hand') && test.beforeHand) await test.beforeHand()
      if (url.endsWith('/commands')) {
        if (['PAIR', 'VECTOR'].includes(o.data.type)) test.lastScore = clone(o.data)
        test.writes++
        if (test.drop) { test.drop = false; return o.fail({}) }
      }
      o.success({ statusCode: res.status, data: json ? JSON.parse(json) : undefined })
    } catch (e) { o.fail(e) }
  }
  function socket() {
    const client = new WebSocket(address.replace('http:', 'ws:') + '/v1/live')
    test.disconnect = () => client.close()
    return {
      get readyState() { return client.readyState },
      onOpen(fn) { client.onopen = fn },
      onClose(fn) { client.onclose = fn },
      onError(fn) { client.onerror = fn },
      onMessage(fn) {
        client.onmessage = ev => {
          assert.deepEqual(Object.keys(JSON.parse(ev.data)), ['revision'], '推送只应携带版本号')
          test.notices++
          fn(ev)
        }
      },
      close() { client.close() },
      send(o) { if (client.readyState === 1) client.send(o.data); else o.fail() }
    }
  }
  const wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
    getDeviceInfo: () => ({ platform: 'devtools' }),
    getWindowInfo: () => ({ statusBarHeight: 31 }), getMenuButtonBoundingClientRect: () => ({ top: 34, height: 36 }),
    getStorageSync: key => clone(storage.get(key)), setStorageSync: (key, val) => storage.set(key, clone(val)),
    removeStorageSync: k => storage.delete(k),
    login: o => o.success({ code: 'dev:' + name }),
    requirePrivacyAuthorize: o => o.success({}),
    getPrivacySetting: o => o.success({ needAuthorization: false }),
    makePhoneCall(o) {
      test.calls.push(o.phoneNumber)
      o.complete({ errMsg: 'makePhoneCall:ok' })
    },
    scanCode(o) {
      assert.deepEqual(Array.from(o.scanType), ['qrCode', 'wxCode'])
      o.success(test.scanResult)
    },
    request, connectSocket: socket,
    cloud: {
      init(o) { assert.equal(o.env, 'sim') },
      callContainer: request,
      async connectContainer(o) {
        assert.equal(o.path, '/v1/live')
        assert.equal(o.config.env, 'sim')
        assert.equal(o.service, 'score')
        return { socketTask: socket() }
      }
    },
    showModal(options) { tips.push(options.content); if (options.success) options.success({ confirm: true }) },
    showToast(options) { tips.push(options.title) },
    setTabBarBadge({ index, text }) { assert.equal(index, 1); test.badge = text },
    removeTabBarBadge({ index }) { assert.equal(index, 1); test.badge = '' },
    navigateTo({ url }) { test.route = url },
    switchTab({ url }) { test.route = url },
    setKeepScreenOn() {}, vibrateShort() {}
  }
  const sandbox = vm.createContext({ wx, Date, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
    App(app) { test.app = app },
    Page(page) {
      test.page = { ...page, data: clone(page.data), setData(patch, done) {
        for (const [key, value] of Object.entries(patch)) {
          const keys = key.split('.')
          const last = keys.pop()
          const target = keys.reduce((o, k) => o[k], this.data)
          target[last] = clone(value)
        }
        if (done) done()
      } }
    } })
  function load(file) {
    if (file === path.join(root, 'lib/cloud-config.js')) {
      return { local, env: 'sim', service: 'score', localPort: new URL(address).port, localActor: name }
    }
    if (files.has(file)) return files.get(file).exports
    const mod = { exports: {} }
    files.set(file, mod)
    const code = fs.readFileSync(file, 'utf8')
    vm.runInContext('(function(require, module, exports){\n' + code + '\n})', sandbox, { filename: file })(
      n => load(require.resolve(path.resolve(path.dirname(file), n))), mod, mod.exports)
    return mod.exports
  }
  load(path.join(root, 'app.js'))
  test.api = load(path.join(root, 'lib/online.js'))
  test.app.onShow()
  assert.equal(test.healthChecks, local ? 0 : 1)
  assert.equal(test.api.identity(), null)
  assert.equal(test.api.ready(), false)
  load(path.join(root, 'page/room/index.js'))
  const page = test.page
  page.onLoad({ view, online: '1' })
  page.onShow()
  test.open = (route, query = {}) => {
    test.page.onUnload?.()
    const target = path.join(root, 'page/' + route + '/index.js')
    files.delete(target)
    load(target)
    test.page.onLoad(query)
    test.page.onShow()
    return test.page
  }
  test.disk = storage
  devices.push(test)
  return test
}

async function cardRooms() {
  for (let i = 0; i < 4; i++) createDevice(i ? 'join' : 'setup')
  const [a, b, c, d] = devices
  const host = a.page
  a.disk.set('zmp.v3.room.settings.MAHJONG', { variant: 'manual', style: 'HOST', capacity: 4 })
  host.chooseVariant(tap({ id: 'manual' }))
  host.adjust(tap({ cmd: 'style', value: 'HOST' }))
  assert.equal(host.data.setup.style, 'SELF')
  host.create()
  await until(() => host.data.accountPanel === 'notice', '首次说明')
  assert.equal(a.api.identity(), null)
  await host.allowLogin()
  assert.equal(a.api.identity(), null)
  chooseAgreements(host, 'terms', 'privacy')
  await host.allowLogin()
  assert.equal(host.data.accountPanel, 'name')
  await host.submitNickname({ detail: { value: { nickname: '青竹' } } })
  await until(() => host.data.screen === 'lobby', '房主创建')
  assert.equal(host.data.room.style, 'SELF')
  assert.equal(a.disk.get('zmp.v3.room.settings.MAHJONG').style, 'SELF')
  const previous = host.data.room.invite
  await host.showCode()
  assert.equal(host.data.qr.kind, 'room')
  host.action(tap({ type: 'ROTATE_INVITE' }))
  await until(() => host.data.room.invite.scene !== previous.scene && !host.data.busy, '更换邀请码')
  assert.equal(host.data.qr, null)
  await host.showCode()
  assert.match(host.data.qr.src, /^data:image\/gif;base64,/)
  const invite = host.data.room.invite
  const id = host.data.room.roomId
  b.scanResult = { result: 'ZMP1:' + previous.scene }
  c.scanResult = { result: 'ZMP1:' + invite.scene }
  const invitation = host.onShareAppMessage({ from: 'button', target: { dataset: { kind: 'invite' } } })
  d.scanResult = { path: invitation.path.slice(1), scanType: 'WX_CODE' }
  for (const [guest, nick] of [[b, '小满'], [c, '小满'], [d, '北风']]) {
    const q = guest.page
    q.scanInvite()
    assert.equal(q.data.scene, guest === b ? previous.scene : invite.scene)
    q.join()
    await until(() => q.data.accountPanel === 'notice', '入座前登录')
    chooseAgreements(q, 'terms', 'privacy')
    await q.allowLogin()
    await q.submitNickname({ detail: { value: { nickname: nick } } })
    if (guest === b) {
      await until(() => guest.tips.some(s => s.includes('邀请不可用')) && !q.data.busy, '旧码失效')
      assert.equal(host.data.room.applications.length, 0)
      assert.equal(q.data.scene, '')
      q.enterCode({ detail: { value: invite.code } })
      q.join()
    }
    await until(() => host.data.room.applications?.length === 1, '申请同步')
    const ticket = host.data.room.applications[0].requestId
    assert.equal(host.data.room.applications[0].nickname, nick)
    await host.action(tap({ type: 'APPROVE', ticket }))
    await until(() => q.data.room?.roomId === id, '批准入座')
    assert.equal(q.data.room.invite, undefined)
  }
  await host.action(tap({ type: 'START' }))
  const all = fn => devices.every(client => fn(client.page.data))
  await until(() => all(x => x.screen === 'table' && x.connection === '已同步'), '四端开局')
  assert.equal(host.data.qr, null)
  assert.equal(host.data.room.invite, undefined)
  assert.ok(devices.every(x => x.notices > 0))
  const oldSeq = host.data.room.seq
  const before = a.notices
  c.page.editProfile()
  await until(() => c.page.data.accountPanel === 'name', '修改昵称')
  await c.page.submitNickname({ detail: { value: { nickname: '阿橙' } } })
  await until(() => all(x => x.table.players[2].nickname === '阿橙'), '实时改名')
  assert.ok(a.notices > before)
  assert.equal(host.data.room.seq, oldSeq)
  assert.equal(host.data.table.players[1].nickname, '小满')
  console.log('PASS 换码后旧码失效，短码、房间二维码与小程序码路径申请入座，房主批准、四端 WebSocket 同步')
  d.page.onHide()
  b.drop = true
  await Promise.all([a, b, c].map(async ({ page }) => {
    page.chooseSeat(tap({ seat: 4 }))
    page.changeEntry(tap({ cmd: 'points', value: 2 }))
    page.previewEntry()
    assert.equal(page.data.screen, 'preview')
    await page.submitEntry()
  }))
  await until(() => b.page.data.unresolved, '响应丢失')
  await b.page.recover()
  d.page.onShow()
  await until(() => all(x => x.room.seq === oldSeq + 3 && x.screen === 'table'), '重发与重连')
  for (const { page } of devices) {
    assert.deepEqual(page.data.room.seats.map(p => p.score), [-2, -2, -2, 6])
    assert.equal(page.data.room.events.length, 3)
  }
  assert.equal(b.writes, 2)
  console.log('PASS 三人并发记分、丢失回执重试一次、离线端重连，均为 -2/-2/-2/+6')
  function previewPair(player, seat, points) {
    player.page.chooseSeat(tap({ seat }))
    player.page.changeEntry(tap({ cmd: 'points', value: points }))
    player.page.previewEntry()
    assert.equal(player.page.data.screen, 'preview')
  }
  // One player pauses on the preview page while another submits a score.
  previewPair(b, 4, 8)
  previewPair(d, 1, 1)
  await d.page.submitEntry()
  await until(() => all(x => x.room.seq === oldSeq + 4), '同局其他人先提交')
  assert.equal(b.page.data.screen, 'preview')
  await b.page.submitEntry()
  await until(() => all(x => x.room.seq === oldSeq + 5), '同局旧预览提交')
  for (const { page } of devices) assert.deepEqual(page.data.room.seats.map(p => p.score), [-1, -10, -2, 13])
  assert.equal(c.page.data.table.canNext, false)
  assert.equal(await c.page.send({ type: 'NEXT' }), false)
  assert.equal(c.api.pending(), null)
  // A background device should recover the corrected score and the new hand on return.
  d.page.onHide()
  previewPair(c, 4, 5)
  host.action(tap({ type: 'REVERSE', target: oldSeq + 5 }))
  await until(() => [a, b, c].every(({ page }) => page.data.room.seq === oldSeq + 6 &&
    page.data.screen === 'table' && !page.data.busy), '撤回后清除受影响的预览')
  assert.equal(c.page.data.form, null)
  host.action(tap({ type: 'NEXT' }))
  await until(() => [a, b, c].every(({ page }) => page.data.room.handNo === 2), '房主换局')
  assert.equal(d.page.data.room.handNo, 1)
  d.page.onShow()
  await until(() => all(x => x.room.handNo === 2 && x.connection === '已同步'), '后台设备恢复到新局')
  for (const [i, { page }] of devices.entries()) {
    assert.equal(page.data.room.mySeat, i + 1)
    assert.deepEqual(page.data.room.seats.map(p => p.score), [-1, -2, -2, 5])
    assert.equal(page.data.table.total, 0)
    assert.equal(page.data.table.canUndo, false)
  }
  previewPair(d, 1, 2)
  await d.page.submitEntry()
  await until(() => all(x => x.room.seq === oldSeq + 8), '第二局第一笔')
  console.log('PASS 并发预览、非房主不能换局、撤回、跨局重连和本人座位')
  await host.action(tap({ type: 'REVIEW' }))
  await until(() => all(x => x.screen === 'review'), '核对状态')
  await c.page.action(tap({ type: 'CONFIRM' }))
  await host.action(tap({ type: 'FINISH' }))
  await until(() => all(x => x.screen === 'report'), '部分确认出报')
  assert.equal(host.data.table.remaining, 2)
  await c.api.rename('更名后')
  const frozen = await c.api.call('GET', '/rooms/' + id)
  assert.equal(frozen.seats[2].nickname, '阿橙')
  for (const [i, client] of devices.entries()) {
    const report = (await client.api.call('GET', '/history'))[0]
    assert.equal(report.roomId, id)
    assert.equal(report.mySeat, i + 1)
    assert.equal(report.score, [1, -2, -2, 3][i])
    assert.equal((await client.api.profile()).roomId, undefined)
  }
  assert.deepEqual(devices.map(d => d.healthChecks), [0, 1, 0, 1])
  console.log('PASS 房主直接生成、实际确认名单和战报昵称冻结')
  const mj = require('../miniprogram/lib/mahjong')
  for (const id of ['battle', 'qiao', 'qing', 'bai', 'river', 'mcr']) {
    host.again()
    host.chooseVariant(tap({ id }))
    host.create()
    await until(() => host.data.screen === 'lobby' && !host.data.busy, '重新开桌 ' + id)
    for (let i = 0; i < 3; i++) assert.equal(await host.send({ type: 'ADD_PROXY' }), true)
    assert.equal(await host.send({ type: 'START' }), true)
    const sample = mj.example(id, host.data.room.options)
    for (const k of sample.room.hands.kongs) {
      host.openEntry(tap({ type: 'KONG', seat: k.seat }))
      host.changeEntry(tap({ cmd: 'kong', value: k.kind }))
      host.previewEntry()
      await host.submitEntry()
      assert.equal(host.data.screen, 'table')
    }
    host.chooseSeat(tap({ seat: 3 }))
    assert.deepEqual([...host.data.form.flags], id === 'qiao' ? ['已敲听'] : [])
    if (id === 'qiao') {
      host.previewEntry()
      assert.equal(host.data.screen, 'preview')
      await host.submitEntry()
      assert.deepEqual(host.data.room.events[0].detail.deltas, [-100, -100, 300, -100])
      assert.equal(await host.send({ type: 'NEXT' }), true)
      host.chooseSeat(tap({ seat: 3 }))
      assert.equal(host.data.knocked, true)
    }
    for (const flag of sample.form.flags) {
      if (!host.data.form.flags.includes(flag)) host.changeEntry(tap({ cmd: 'flag', value: flag }))
    }
    for (const field of ['flowers', 'wild', 'root']) {
      for (let n = 0; n < sample.form[field]; n++) host.changeEntry(tap({ cmd: 'count', field, delta: 1 }))
    }
    host.previewEntry()
    const delta = host.data.preview.deltas
    assert.deepEqual(delta, sample.result.deltas)
    await host.submitEntry()
    assert.equal(host.data.screen, 'table')
    assert.equal(host.data.room.events[0].type, 'HU')
    assert.deepEqual(host.data.room.events[0].detail.deltas, delta)
    assert.equal(host.data.room.events[0].detail.fan, sample.result.fan)
    if (id === 'battle') {
      assert.equal(host.data.table.players[2].retired, true)
      assert.equal(await host.send({ type: 'REVERSE', targetSeq: host.data.room.seq }), true)
      assert.equal(host.data.table.players[2].retired, false)
      assert.equal(host.data.room.hands.kongs.length, 1)
      assert.deepEqual(host.data.room.seats.map(s => s.score), [-2, -2, 6, -2])
      assert.equal(await host.send({ type: 'NEXT' }), true)
      assert.deepEqual(host.data.room.hands, { won: [], kongs: [] })
    }
    await host.action(tap({ type: 'REVIEW' }))
    await host.action(tap({ type: 'FINISH' }))
    assert.equal(host.data.screen, 'report')
  }
  console.log('PASS 六种麻将从原生表单到 Java 复算及冻结战报，逐座分数和番数一致')
  for (const game of ['POKER', 'GENERIC']) await directScoring(game, a, b, c, d)
  // a 已主持 9 桌。本组用其他房主，保持每个测试账号都在每小时 10 桌以内。
  assert.equal(a.disk.get('zmp.v3.mahjong.last'), 'mcr')
  for (const [client, game] of [[d, 'MAHJONG'], [b, 'POKER']]) {
    const before = client.roomCreates
    client.open('home').room(tap({ game }))
    const [route, query] = client.route.split('?')
    assert.equal(route, '/page/room/index')
    const page = client.open('room', Object.fromEntries(new URLSearchParams(query)))
    assert.equal(page.data.quickSetup, true)
    assert.equal(page.data.online, true)
    assert.equal(page.data.setup.variant, 'manual')
    await Promise.all([page.create(), page.create()])
    await until(() => page.data.screen === 'lobby' && !page.data.busy, labels[game] + '从首页建房')
    assert.equal(client.roomCreates, before + 1)
    assert.equal(page.data.room.game, game)
    assert.equal(page.data.room.capacity, 4)
    assert.equal(page.data.room.style, 'SELF')
    assert.equal(page.data.room.variant, 'manual')
    assert.match(page.data.room.invite.code, /^\d{6}$/)
    assert.ok(!client.disk.has('zmp.v3.local.active'))
    assert.equal(await page.send({ type: 'CANCEL' }), true)
    const edit = client.open('room', { game })
    if (game === 'POKER') {
      edit.adjust(tap({ cmd: 'capacity', value: 8 }))
      edit.adjust(tap({ cmd: 'style', value: 'HOST' }))
    } else {
      edit.chooseVariant(tap({ id: 'battle' }))
      edit.adjust(tap({ cmd: 'expand' }))
      assert.equal(edit.data.choicesOpen, true)
      edit.adjust(tap({ cmd: 'options', field: 'base', value: 5 }))
    }
    await edit.create()
    await until(() => edit.data.screen === 'lobby' && !edit.data.busy, '调整后直接建房')
    assert.equal(edit.data.room.style, 'SELF')
    assert.equal(edit.data.room.capacity, game === 'POKER' ? 8 : 4)
    const expected = clone(edit.data.setup)
    assert.equal(await edit.send({ type: 'CANCEL' }), true)
    const repeated = client.open('room', { game })
    if (game === 'MAHJONG') {
      assert.equal(repeated.data.setup.variant, 'manual')
      repeated.chooseVariant(tap({ id: 'battle' }))
    }
    assert.deepEqual(repeated.data.setup, expected)
    assert.equal(repeated.data.online, true)
  }
  console.log('PASS 已登录用户从首页点麻将或扑克再点创建房间即可邀请，连点只建一桌')
  const original = await a.api.call('GET', '/rooms/' + id)
  await c.api.erase('HISTORY', c.api.identity().accountScope)
  assert.equal((await c.api.call('GET', '/history')).length, 0)
  assert.equal((await c.api.profile()).nickname, '更名后')
  const former = d.api.identity().accountScope
  await d.api.erase('ACCOUNT', former)
  assert.equal(d.api.ready(), false)
  assert.equal(d.api.identity(), null)
  await assert.rejects(d.api.profile(), { code: 'CONSENT' })
  const anonymized = await a.api.call('GET', '/rooms/' + id)
  assert.deepEqual(anonymized.seats.map(p => p.score), original.seats.map(p => p.score))
  assert.deepEqual(anonymized.seats.slice(2).map(p => p.nickname), ['已匿名', '已匿名'])
  assert.notEqual((await d.api.login(true)).accountScope, former)
  assert.equal((await d.api.call('GET', '/history')).length, 0)
  console.log('PASS 四人同桌清除个人战绩与注销，其他人保留匿名比分，重新登录不恢复已删除记录')
}

async function directScoring(game, a, b, c, d) {
  const label = labels[game]
  async function start(owner, guests, style = 'SELF') {
    const host = owner.open('room', { view: 'setup', game, online: '1' })
    if (game === 'GENERIC') host.adjust(tap({ cmd: 'style', value: style }))
    host.create()
    await until(() => host.data.screen === 'lobby' && !host.data.busy, label + '开桌')
    assert.equal(host.data.room.game, game)
    assert.equal(host.data.room.style, style)
    for (const { page } of guests) {
      page.again()
      page.onLoad({ view: 'join' })
      page.enterCode({ detail: { value: host.data.room.invite.code } })
      page.join()
      await until(() => host.data.room.applications.length === 1, label + '入座申请')
      await host.action(tap({ type: 'APPROVE', ticket: host.data.room.applications[0].requestId }))
      await until(() => page.data.screen === 'lobby', label + '入座')
    }
    for (let i = guests.length + 1; i < host.data.room.capacity; i++) assert.equal(await host.send({ type: 'ADD_PROXY' }), true)
    assert.equal(await host.send({ type: 'START' }), true)
    const group = [owner, ...guests]
    await until(() => group.every(p => p.page.data.screen === 'table' && p.page.data.connection === '已同步'), label + '同步')
    return group
  }
  async function finish(group) {
    await group[0].page.action(tap({ type: 'REVIEW' }))
    await group[0].page.action(tap({ type: 'FINISH' }))
    await until(() => group.every(p => p.page.data.screen === 'report'), label + '出报')
  }
  const players = await start(a, [b, c, d])
  const initial = a.page.data.room.seq
  await Promise.all(players.map(async (client, i) => {
    const { page, writes } = client
    assert.deepEqual(page.data.table.payers.map(p => p.seat), [i + 1])
    page.chooseSeat(tap({ seat: (i + 1) % 4 + 1 }))
    page.changeEntry(tap({ cmd: 'points', value: [1, 2, 5, 10][i] }))
    assert.equal(page.data.screen, 'entry')
    assert.equal(page.data.preview.fromLabel, '我')
    await Promise.all([page.submitEntry(), page.submitEntry()])
    assert.equal(client.writes, writes + 1, '双击只能写一笔')
    assert.equal(client.lastScore.type, 'PAIR')
    assert.ok(!('from' in client.lastScore) && !('proxySeat' in client.lastScore))
  }))
  await until(() => players.every(p => p.page.data.room.seq === initial + 4 && p.page.data.screen === 'table'), '四人直接记分')
  for (const { page } of players) assert.deepEqual(page.data.room.seats.map(p => p.score), [9, -1, -3, -5])
  await finish(players)
  console.log('PASS ' + label + '四个账号各自直接给分，双击各记一笔，四端一致 +9/-1/-3/-5')

  const mixed = await start(b, [a])
  assert.deepEqual(b.page.data.table.payers.map(p => p.seat), [1, 3, 4])
  assert.deepEqual(a.page.data.table.payers.map(p => p.seat), [2])
  b.page.chooseSeat(tap({ seat: 1 }))
  b.page.changeEntry(tap({ cmd: 'person', field: 'from', value: 3 }))
  b.page.changeEntry(tap({ cmd: 'points', value: 10 }))
  await b.page.submitEntry()
  assert.equal(b.lastScore.proxySeat, 3)
  await until(() => a.page.data.room.seats[0].score === 10, '代记位给房主记分')
  for (const { page } of mixed) assert.deepEqual(page.data.room.seats.map(p => p.score), [10, 0, -10, 0])
  await finish(mixed)
  console.log('PASS ' + label + '账号和代记位混桌，房主只可代记未登录座位，代记位可给房主记分')

  if (game === 'POKER') {
    c.disk.set('zmp.v3.room.settings.POKER', { variant: 'manual', capacity: 2, style: 'HOST' })
    const pair = await start(c, [d])
    assert.equal(c.page.data.room.capacity, 2)
    assert.equal(c.disk.get('zmp.v3.room.settings.POKER').style, 'SELF')
    d.page.openEntry(tap({}))
    assert.equal(d.page.data.form.seat, 1)
    d.page.changeEntry(tap({ cmd: 'points', value: 10 }))
    await d.page.submitEntry()
    await until(() => pair.every(p => p.page.data.room.seats[0].score === 10), '双人扑克给分同步')
    for (const { page } of pair) assert.deepEqual(page.data.room.seats.map(p => p.score), [10, -10])
    await finish(pair)
    console.log('PASS 双人扑克沿用旧人数，自动选中对方，旧统一记分偏好不影响各自记分')
    return
  }
  const unified = await start(c, [d], 'HOST')
  assert.equal(d.page.data.table.canEnter, false)
  d.page.chooseSeat(tap({ seat: 1 }))
  assert.equal(d.page.data.screen, 'table')
  c.page.openEntry(tap({}))
  assert.equal(c.page.data.form.type, 'VECTOR')
  for (const [index, value] of ['-5', '-5', '10'].entries()) {
    c.page.changeEntry({ ...tap({ cmd: 'value', index }), detail: { value } })
  }
  await c.page.submitEntry()
  assert.deepEqual(c.lastScore.changes, [-5, -5, 10, 0])
  await until(() => d.page.data.room.seats[2].score === 10, '统一记分同步')
  await finish(unified)
  console.log('PASS ' + label + '房主统一记分，收支平衡后一次提交，成员查看同步结果')
}

const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin/java') : 'java'
const backend = process.env.BLACK8_BACKEND_DIR || path.join(__dirname, '../server')
const jar = path.resolve(backend, 'target/score-server.jar')
if (!fs.existsSync(jar)) throw new Error('请先打包后端，并将 BLACK8_BACKEND_DIR 指向含 target/score-server.jar 的后端仓库根目录')
const child = spawn(java, ['-jar', jar,
  '--spring.profiles.active=local', '--server.address=127.0.0.1', '--server.port=0', '--zmp.live-delay-ms=125',
  '--spring.datasource.url=jdbc:h2:mem:smoke;MODE=MySQL;DATABASE_TO_LOWER=TRUE;LOCK_TIMEOUT=6000'],
{ stdio: ['ignore', 'pipe', 'inherit'] })
process.on('exit', () => { if (child.exitCode === null && !child.killed) child.kill('SIGTERM') })
let bootOutput = ''
let bootFailure = ''
child.once('error', error => { bootFailure = '无法启动 Java，请检查 JAVA_HOME 和 JDK 版本 (' + error.code + ')' })
child.stdout.setEncoding('utf8')
child.stdout.on('data', chunk => {
  if (address) return
  // Tomcat's startup message may straddle chunks. Never copy raw application logs into test errors.
  bootOutput = (bootOutput + chunk).slice(-16384)
  const port = bootOutput.match(/Tomcat started on port (\d+)\b(?=\s)/)
  if (port) { address = 'http://127.0.0.1:' + port[1]; bootOutput = '' }
})
;(async () => {
  try {
    await until(() => {
      if (bootFailure) throw new Error(bootFailure)
      if (child.exitCode !== null || child.signalCode) {
        const cause = bootOutput.match(/(?:[\w.]+Exception|Operation not permitted|Permission denied)/g)
        throw new Error('本机 Java 服务提前退出，原因 ' + (cause?.at(-1) || child.signalCode || child.exitCode))
      }
      return address
    }, '启动 Java 服务', 20000)
    if (!process.argv.includes('--events-only')) {
      if (!process.argv.includes('--pool-only')) await cardRooms()
      await require('./pool-e2e')(createDevice, until)
    }
    if (!process.argv.includes('--pool-only')) await require('./events-e2e')(createDevice, until)
  } finally {
    devices.forEach(d => d.page.onUnload())
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit') }
  }
})().catch(err => { console.error(err); process.exitCode = 1 })
