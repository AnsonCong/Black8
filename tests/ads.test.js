const test = require('node:test')
const assert = require('node:assert/strict')
const { mockDevice, launch, tap, restart } = require('./helpers')
const variants = require('../miniprogram/lib/variants')
const ads = require('../miniprogram/lib/ads')

function measureSpace() {
  const callbacks = []
  wx.createSelectorQuery = () => {
    const selectors = []
    return {
      select(id) { return { boundingClientRect() { selectors.push(id) } } },
      exec(done) {
        assert.deepEqual(selectors, ['#ad-placeholder', '#room-footer'])
        callbacks.push(gap => done([{ top: 500 }, { top: 500 + gap }]))
      }
    }
  }
  return callbacks
}

test('首页、桌球、麻将、扑克、战绩五个原生模板按场景独立，通用暂归入扑克', () => {
  const id = slot => ads.data(slot).adUnit
  const ids = ['home', 'eight', 'mahjong', 'poker', 'history'].map(id)
  for (const value of ids) assert.match(value, /^adunit-[0-9a-f]{16}$/)
  assert.equal(new Set(ids).size, 5)
  for (const slot of ['nine', 'snooker', 'draw', 'rotation']) assert.equal(id(slot), id('eight'))
  assert.equal(id('calculator'), id('mahjong'))
  assert.equal(id('result'), id('history'))
  assert.equal(id('generic'), id('poker'))
  for (const [game, slot] of Object.entries({
    EIGHT: 'eight', NINE: 'eight', SNOOKER: 'eight', MAHJONG: 'mahjong', POKER: 'poker', GENERIC: 'poker'
  })) {
    assert.equal(ads.roomSlot({ game, state: 'WAITING' }), '')
    assert.equal(id(ads.roomSlot({ game, state: 'PLAYING' })), id(slot))
    assert.equal(ads.roomSlot({ game, state: 'REVIEW' }), '')
    assert.equal(id(ads.roomSlot({ game, state: 'FINISHED' })), id('history'))
  }
  assert.equal(id(ads.roomSlot({ game: 'DRAW', state: 'PLAYING' })), '')
})

test('仅记分场景配置 120 秒原生刷新，分球和随手算共用原生位但保持静态', () => {
  for (const slot of ['eight', 'nine', 'snooker', 'mahjong', 'poker', 'generic', 'rotation']) {
    assert.equal(ads.data(slot).adInterval, 120, slot)
  }
  for (const slot of ['home', 'draw', 'history', 'result', 'calculator', '', 'unknown']) {
    assert.equal(ads.data(slot).adInterval, null, slot)
  }
})

function scoringSpace() {
  const tasks = []
  wx.getWindowInfo = () => ({ windowHeight: 844, screenHeight: 844, safeArea: { bottom: 810 } })
  wx.createSelectorQuery = () => ({
    select(selector) {
      assert.equal(selector, '#score-ad-anchor')
      return { boundingClientRect() {} }
    },
    exec(done) { tasks.push((top, width = 320) => done([{ top, width }])) }
  })
  return tasks
}

test('竖屏单机广告给安全区和操作区留足距离，旧尺寸、后台和关闭后的回调无效', t => {
  restart()
  mockDevice()
  const tasks = scoringSpace()
  const page = launch('page/chinese8ball/index')
  t.after(() => page.onUnload())
  const current = () => page.data.spaceForAd
  const stale = tasks.shift()
  page.score(tap({ index: 0, delta: 1 }))
  tasks.shift()(607)
  assert.equal(current(), false)
  stale(606)
  assert.equal(current(), false)
  page.onResize()
  tasks.shift()(606)
  assert.equal(current(), true)
  page.onResize()
  const hidden = tasks.shift()
  page.onHide()
  hidden(700)
  assert.equal(current(), true)
  page.onShow()
  tasks.shift()(700)
  assert.equal(current(), false)
  page.onResize()
  tasks.shift()(650, 200)
  assert.equal(current(), true)
  page.toggleWide()
  assert.equal(current(), false)
  assert.equal(tasks.length, 0)
  page.toggleWide()
  page.adClose()
  tasks.shift()(400)
  page.onResize()
  assert.equal(current(), false)
  assert.equal(tasks.length, 0)
  page.score(tap({ index: 1, delta: 1 }))
  assert.deepEqual(page.data.board.scores, [1, 1])
})

test('轮台看排名时收起同一个广告，返回不重置，广告失败不阻塞换人或撤销', () => {
  restart()
  mockDevice()
  const tasks = scoringSpace()
  const page = launch('page/rotation/index')
  page.start()
  tasks.shift()(600)
  assert.equal(page.data.spaceForAd, true)
  page.rank()
  assert.equal(page.data.panel, 'rank')
  assert.equal(page.data.spaceForAd, true)
  page.back()
  tasks.shift()(600)
  assert.equal(page.data.spaceForAd, true)
  page.adError({ detail: { errCode: 1004 } })
  page.win(tap({ count: 0, id: 0 }))
  assert.equal(page.data.pair[1].id, 2)
  page.undo()
  assert.equal(page.data.pair[1].id, 1)
  assert.equal(page.data.adHidden, true)
  assert.equal(tasks.length, 0)
  page.onUnload()
})

test('九球最近三笔显示每次实际变化，换人和撤回保持与完整明细一致', t => {
  restart()
  mockDevice()
  const page = launch('page/chase9ball/index')
  const game = require('../miniprogram/lib/game')
  t.after(() => page.onUnload())
  page.update(game.configure(page.match, { names: ['甲', '乙', '丙', '丁'], linked: true }))
  for (const [index, value] of [[0, 1], [1, -3], [0, 4], [3, 10]]) {
    page.selectPlayer(tap({ index }))
    page.score(tap({ value }))
  }
  const latest = () => page.data.recent.map(item => [item.name, item.change])
  assert.deepEqual(latest(), [['丁', '+30'], ['甲', '+12'], ['乙', '-9']])
  assert.deepEqual(page.data.recent.map(r => r.text), game.timeline(page.match, 3).reverse().map(r => r.text))
  page.undo()
  assert.deepEqual(latest(), [['甲', '+12'], ['乙', '-9'], ['甲', '+3']])
})

test('同一桌进入战报切换广告位，记分时关过的广告不会在出报时重新出现', async () => {
  for (const closed of [false, true]) {
    mockDevice()
    const page = launch('page/room/index', { game: 'GENERIC' })
    page.create()
    assert.equal(page.data.adUnit, ads.data('poker').adUnit)
    assert.equal(page.data.adInterval, 120)
    page.adError({ detail: { errCode: 1004 } })
    if (closed) page.adClose()
    await page.send({ type: 'VECTOR', changes: [-1, 1, 0, 0] })
    await page.send({ type: 'REVIEW' })
    assert.equal(page.data.adAllowed, false)
    assert.equal(page.data.adInterval, null)
    await page.send({ type: 'FINISH' })
    assert.equal(page.data.screen, 'report')
    assert.equal(page.data.adUnit, ads.data('history').adUnit)
    assert.equal(page.data.adInterval, null)
    assert.equal(page.data.adHidden, false)
    assert.equal(page.data.adClosed, closed)
    page.onUnload()
  }
})

test('首页广告无填充时收起，允许后续加载成功，用户关闭后不因切换页面重开', t => {
  const { events } = mockDevice()
  let envVersion = 'develop'
  wx.getAccountInfoSync = () => ({ miniProgram: { envVersion } })
  const logs = []
  t.mock.method(console, 'info', (...args) => logs.push(args))
  const page = launch('page/home/index')
  assert.equal(page.data.adSlot, 'home')
  assert.match(page.data.adUnit, /^adunit-/)
  page.adError({ detail: { errCode: 1004, errMsg: 'private' } })
  assert.equal(page.data.adHidden, true)
  assert.deepEqual(logs, [['[广告]', 'home', '加载失败', '1004']])
  envVersion = 'release'
  page.adLoad()
  assert.equal(page.data.adHidden, false)
  page.adClose()
  page.onHide()
  page.onShow()
  page.adLoad()
  assert.equal(page.data.adClosed, true)
  assert.equal(logs.length, 1)
  assert.ok(!events.some(([name]) => ['modal', 'toast'].includes(name)))
})

test('本机首笔记分、明细返回和切后台不卸载广告，手动关闭后本桌不再出现', async () => {
  mockDevice()
  const sizes = measureSpace()
  const page = launch('page/room/index', { game: 'GENERIC' })
  page.create()
  sizes.shift()(155)
  assert.equal(page.data.adAllowed, true)
  await page.send({ type: 'VECTOR', changes: [-1, 1, 0, 0] })
  assert.equal(page.data.adAllowed, true)
  sizes.shift()(155)
  page.log()
  page.back()
  assert.equal(page.data.adAllowed, true)
  sizes.shift()(155)
  page.onHide()
  page.onShow()
  sizes.shift()(155)
  assert.equal(page.data.adAllowed, true)
  page.adClose()
  await page.send({ type: 'NEXT' })
  assert.equal(page.data.adClosed, true)
  assert.equal(sizes.length, 0)
  page.onUnload()
})

test('联机记分按可用空间展示，忽略过期测量，回到大屏可以恢复，分球不请求广告', () => {
  mockDevice()
  const sizes = measureSpace()
  const page = launch('page/room/index', { game: 'EIGHT', online: '1' })
  const room = { ...variants.setup('EIGHT', 'manual', true), roomId: 'one', state: 'PLAYING',
    handNo: 1, handCount: 0, revision: 1, seq: 1, hostSeat: 1, mySeat: 1,
    seats: [{ seat: 1, nickname: '甲', score: 0 }, { seat: 2, nickname: '乙', score: 0 }] }
  page.accept(room, true)
  sizes.shift()(119)
  assert.equal(page.data.adAllowed, false)
  page.onResize()
  sizes.shift()(120)
  assert.equal(page.data.adAllowed, true)
  page.accept({ ...room, revision: 2, seq: 2 }, true)
  assert.equal(page.data.adAllowed, true)
  const older = sizes.shift()
  page.onResize()
  sizes.shift()(85)
  older(160)
  assert.equal(page.data.adAllowed, false)
  page.onResize()
  sizes.shift()(155)
  assert.equal(page.data.adAllowed, true)
  page.onResize()
  page.accept({ ...room, revision: 3, state: 'REVIEW' }, true)
  sizes.shift()(155)
  assert.equal(page.data.adAllowed, false)
  page.accept({ ...room, ...variants.setup('DRAW', 'manual', true), roomId: 'two' }, true)
  assert.equal(sizes.length, 0)
  assert.equal(page.data.adAllowed, false)
  page.onUnload()
})
