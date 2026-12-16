const test = require('node:test')
const assert = require('node:assert/strict')
const { mockDevice, launch, restart, tap } = require('./helpers')
const { example, draw, finish } = require('./cup-fixtures')
const tick = () => new Promise(resolve => setImmediate(resolve))
const hall = 'page/events/index'
const detail = 'page/tournament/index'
const done = (props = {}) => ({ ...finish(draw(8)), owner: false, ...props })
const list = n => Array.from({ length: n }, (_, k) => ({ ...example(), id: 'cup-' + k }))
const configured = require('../miniprogram/lib/ads')
const id = slot => (slot === 'cupPoster' ? configured.posterVideoId : configured.data(slot).adUnit) ||
  'adunit-' + ({ cupReview: 'a', cupHall: 'b', cupPoster: 'c' })[slot].repeat(16)

function setup(t, cup = done(), disk) {
  restart()
  const device = mockDevice(disk)
  const ads = require('../miniprogram/lib/ads')
  const api = require('./cup-fixtures').signedIn(t)
  t.mock.method(api, 'call', async () => ({ items: [], pending: 0 }))
  const original = ads.data
  const observers = []
  const pages = []
  let items = list(5)
  // 优先用实际配置校验路由，仅在主动停用时为单测注入替代值。wx 全部离线模拟。
  if (!original('cupHall').adUnit || !original('cupReview').adUnit) {
    t.mock.method(ads, 'data', slot => ['cupHall', 'cupReview'].includes(slot)
      ? { ...original(slot), adUnit: id(slot) } : original(slot))
  }
  if (!ads.posterVideoId) ads.posterVideoId = id('cupPoster')
  t.mock.method(api, 'discover', async (method) => method === 'GET' ? items : cup)
  wx.createIntersectionObserver = page => {
    const observer = {
      page, relativeToViewport({ bottom }) { assert.ok(bottom > 0); return this },
      observe(selector, fn) { assert.equal(selector, '#cup-ad-anchor'); this.fire = (top = 400) => fn({
        intersectionRatio: top === null ? 0 : 1, boundingClientRect: { top }
      }) },
      disconnect() { this.closed = true }
    }
    observers.push(observer)
    return observer
  }
  t.after(() => pages.forEach(p => { if (!p._unloaded) p.onUnload() }))
  async function open(route = detail, query = { id: cup.id }) {
    const page = launch(route, query)
    pages.push(page)
    await tick()
    return page
  }
  return { ...device, open, observers, api, ads, items: rows => { items = rows } }
}

test('赛事位置可独立停用，与旧原生位分离，激励 ID 不能传给原生模板', () => {
  restart()
  const ads = require('../miniprogram/lib/ads')
  const ids = ['home', 'eight', 'poker', 'mahjong', 'history', 'cupHall', 'cupReview'].map(s => ads.data(s).adUnit)
  const units = ids.concat(ads.posterVideoId).filter(Boolean)
  for (const value of units) assert.match(value, /^adunit-[0-9a-f]{16}$/)
  assert.equal(new Set(units).size, units.length)
  assert.equal(ads.data('cupPoster').adUnit, '')
  assert.equal(ads.data('cupReview').adInterval, null)
  assert.equal(ads.data('cupHall').adInterval, null)
})

test('满四场才按可见性加载，筛选、切后台、关广告和回看同次赛事均不补拉', async t => {
  const { open, items, observers } = setup(t)
  items(list(3))
  const page = await open(hall)
  assert.equal(observers.length, 0)
  items(list(4))
  await page.refresh()
  assert.equal(observers.length, 1)
  const old = observers[0]
  old.fire(null)
  assert.equal(page.data.adUnit, '')
  page.sheet(tap({ panel: 'city' }))
  old.fire()
  assert.equal(page.data.adUnit, '')
  page.close()
  observers.at(-1).fire()
  assert.equal(page.data.adUnit, id('cupHall'))
  page.adLoad()
  page.onHide()
  const report = await open()
  assert.equal(report.data.adUnit, '')
  assert.equal(observers.length, 2)
  report.onUnload()
  page.onShow()
  await tick()
  assert.equal(page.data.adUnit, id('cupHall'))
  page.adClose()
  page.filter(tap({ field: 'phase', index: 1 }))
  await tick()
  page.enter(tap({ section: 'mine' }))
  page.enter(tap({ section: 'hall' }))
  await tick()
  assert.equal(page.data.adUnit, '')
  assert.equal(observers.length, 2)
  page.onHide()
  launch('page/me/index').onUnload()
  page.onShow()
  await tick()
  observers.at(-1).fire()
  assert.equal(page.data.adUnit, id('cupHall'))
})

test('有待办、下一场、我的赛事、身份加载中和获取待办失败均不插广告', async t => {
  const { api, open, observers } = setup(t)
  let respond
  t.mock.method(api, 'call', () => new Promise(resolve => { respond = resolve }))
  const page = await open(hall)
  assert.equal(page.data.mineLoading, true)
  assert.equal(observers.length, 0)
  respond({ items: [], pending: 1 })
  await tick()
  assert.equal(observers.length, 0)
  const pending = page.loadMine()
  respond({ items: [{ ...example(), next: { no: 1, round: 1, a: 1, b: 2 } }], pending: 0 })
  await pending
  assert.ok(page.data.next)
  assert.equal(observers.length, 0)
  const failure = page.loadMine()
  respond(Promise.reject(new Error('缺少响应')))
  await failure
  assert.equal(observers.length, 0)
  page.enter(tap({ section: 'mine' }))
  const clear = page.loadMine()
  respond({ items: [], pending: 0 })
  await clear
  assert.equal(observers.length, 0)
  page.enter(tap({ section: 'hall' }))
  await tick()
  assert.equal(observers.length, 1)
  page.onHide()
  observers[0].fire()
  assert.equal(page.data.adUnit, '')
})

test('只有主动回看完赛详情的非主办方出现静态回顾位，自动完赛、扫码和本机快赛跳过', async t => {
  const c = done({ me: 0 })
  const { open, observers } = setup(t, c)
  const invite = await open(detail, { scene: c.scene })
  assert.equal(observers.length, 0)
  invite.onUnload()
  const local = await open(detail, { mode: 'quick' })
  local.present({ ...c, local: true })
  local.onUnload()
  const review = await open(detail, { id: c.id, report: '1' })
  assert.equal(observers.length, 1)
  review.chooseTab(tap({ tab: 'tree' }))
  observers[0].fire()
  assert.equal(review.data.adUnit, '')
  review.chooseTab(tap({ tab: 'overview' }))
  assert.equal(observers.length, 2)
  observers[1].fire()
  assert.equal(review.data.adUnit, id('cupReview'))
  review.adError({ detail: { errCode: 1004 } })
  review.adLoad()
  assert.equal(review.data.adClosed, true)
  assert.equal(review.data.adHidden, true)
  await review.retry()
  review.chooseTab(tap({ tab: 'games' }))
  review.chooseTab(tap({ tab: 'overview' }))
  assert.equal(observers.length, 2)
  assert.equal(review.data.adUnit, '')
  review.onUnload()
})

test('从进行中到决赛同步结束不能触发回顾广告，主办方也不触发', async t => {
  const { observers, open } = setup(t, { ...draw(8), owner: false })
  const page = await open()
  page.present(done())
  page.chooseTab(tap({ tab: 'overview' }))
  page.present(done())
  assert.equal(page.data.adUnit, '')
  assert.equal(observers.length, 0)
  page.onUnload()
  const host = setup(t, done({ owner: true }))
  await host.open()
  assert.equal(host.observers.length, 0)
})

test('详情先展示时大厅不再请求，旧观察器不能越过页面和标签边界', async t => {
  const { observers, open } = setup(t)
  const page = await open(hall)
  page.onHide()
  const report = await open()
  observers[0].fire()
  assert.equal(page.data.adUnit, '')
  observers[1].fire()
  assert.equal(report.data.adUnit, id('cupReview'))
  report.onUnload()
  page.onShow()
  await tick()
  assert.equal(page.data.adUnit, '')
  assert.equal(observers.length, 2)
})

function mockPoster() {
  const outputs = [], views = [], videos = []
  const render = { fail: false }
  wx.createSelectorQuery = () => {
    const labels = []
    const ctx = new Proxy({}, { get(obj, prop) {
      if (prop === 'fillText') return text => labels.push(text)
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => ({ addColorStop() {} })
      return () => {}
    } })
    return {
      in() { return this }, select() { return this }, fields() { return this },
      exec(done) { done([{ node: { labels, getContext: () => ctx } }]) }
    }
  }
  wx.canvasToTempFilePath = o => {
    if (render.fail) return o.fail(new Error('画布失败'))
    outputs.push(o.canvas.labels)
    o.success({ tempFilePath: 'wxfile://test-' + outputs.length })
  }
  wx.previewImage = data => views.push(data.urls[0])
  wx.createRewardedVideoAd = ({ adUnitId }) => {
    const handlers = {}
    const ad = { handlers, adUnitId, shows: 0, load() {}, show() { this.shows++; return Promise.resolve() } }
    for (const k of ['Load', 'Close', 'Error']) {
      ad['on' + k] = fn => { handlers[k] = fn }
      ad['off' + k] = fn => { if (handlers[k] === fn) delete handlers[k] }
    }
    videos.push(ad)
    return ad
  }
  return { outputs, views, videos, render }
}

const selectGold = async p => { p.choosePoster(tap({ kind: 'gold' })); await tick() }
async function preview(p, ad) {
  ad.handlers.Load()
  await selectGold(p)
  assert.equal(p.data.posterKind, 'preview')
  assert.ok(p.data.posterPath)
}

test('未配 ID、能力缺失、无填充、中途关闭、播放出错全都保留免费的保存入口', async t => {
  const { ads, open, disk } = setup(t)
  const p = await open()
  const { videos, views } = mockPoster()
  const create = wx.createRewardedVideoAd
  for (const mode of ['disabled', 'missing', 'empty', 'cancel', 'reject', 'invalid']) {
    ads.posterVideoId = mode === 'disabled' ? '' : id('cupPoster')
    wx.createRewardedVideoAd = mode === 'missing' ? undefined : create
    p.poster()
    await tick()
    const basic = p.data.posterPath
    assert.ok(basic)
    const ad = videos.at(-1)
    if (mode === 'empty') ad.handlers.Error({ errCode: 1004 })
    if (['cancel', 'reject', 'invalid'].includes(mode)) {
      await preview(p, ad)
      p.viewPoster()
      assert.deepEqual(views, [])
      if (mode === 'reject') ad.show = () => Promise.reject({ errCode: 1003 })
      p.unlockPoster()
      if (mode !== 'reject') ad.handlers.Close(mode === 'invalid' ? undefined : { isEnded: false })
      await tick()
    }
    assert.equal(p.data.watching, false)
    assert.equal(p.data.videoReady, false)
    assert.equal(p.data.posterKind, 'standard')
    assert.equal(p.data.honorUntil, 0)
    assert.equal(p.data.posterPath, basic)
    assert.equal(disk.has('black8.v1.cup.honor'), false)
    p.viewPoster()
    assert.deepEqual(views.splice(0), [basic])
    p.close()
  }
  assert.equal(videos.length, 4)
})

test('主动完整观看一次，仅本机本场解锁 30 天，重复回调、绘制失败和重开不重复看', async t => {
  const { open, disk } = setup(t)
  const p = await open()
  const { videos, outputs, views, render } = mockPoster()
  p.poster()
  await tick()
  assert.equal(p.data.posterKind, 'standard')
  assert.equal(p.data.videoReady, false)
  const ad = videos[0]
  assert.equal(ad.adUnitId, id('cupPoster'))
  ad.handlers.Close({ isEnded: true })
  assert.equal(p.data.honorUntil, 0)
  await preview(p, ad)
  assert.equal(ad.shows, 0)
  assert.match(outputs.at(-1).join(), /效果预览/)
  assert.doesNotMatch(outputs.at(-1).join(), /球友|赛事号|012345/)
  const close = ad.handlers.Close
  p.unlockPoster()
  p.unlockPoster()
  assert.equal(ad.shows, 1)
  render.fail = true
  const start = Date.now()
  p.onHide()
  close({ isEnded: true })
  p.onShow()
  await tick()
  assert.ok(p.data.honorUntil >= start + 30 * 86400000)
  assert.ok(p.data.honorUntil <= Date.now() + 30 * 86400000)
  const until = p.data.honorUntil
  close({ isEnded: true })
  assert.deepEqual(ad.handlers, {})
  assert.equal(p.data.posterKind, 'gold')
  assert.ok(p.data.error)
  assert.equal(p.data.posterPath, '')
  render.fail = false
  p.viewPoster()
  await tick()
  assert.equal(p.data.error, '')
  p.viewPoster()
  assert.equal(views[0], p.data.posterPath)
  assert.match(outputs.at(-1).join(), /赛事号/)
  assert.doesNotMatch(outputs.at(-1).join(), /球友|效果预览/)
  p.posterNames()
  await tick()
  assert.match(outputs.at(-1).join(), /球友/)
  p.close()
  p.poster()
  await tick()
  await selectGold(p)
  assert.equal(p.data.anonymous, true)
  assert.equal(p.data.honorUntil, until)
  assert.equal(p.data.posterKind, 'gold')
  assert.equal(videos.length, 1)
  const stored = disk.get('black8.v1.cup.honor')
  assert.deepEqual(stored, { [p.data.c.id]: until })
  const c = p.data.c
  p.onUnload()
  restart()
  mockDevice(disk)
  const reward = require('../miniprogram/lib/cup-reward')
  assert.equal(reward.expiry(c, false, until - 1), until)
  assert.equal(reward.expiry({ ...c, id: 'other' }), 0)
  assert.equal(reward.expiry(c, false, until), 0)
  assert.deepEqual(disk.get('black8.v1.cup.honor'), {})
})

test('视频只给云端完赛主办方与正式参赛者，切账号或关闭面板后旧回调失效', async t => {
  const { open, disk } = setup(t)
  const p = await open()
  const { videos } = mockPoster()
  for (const c of [example(), draw(8), done({ me: 0 }), done({ local: true }), done({ me: 50 })]) {
    p.present(c)
    p.poster()
    await tick()
    assert.ok(p.data.posterPath)
    assert.equal(videos.length, 0)
    p.close()
  }
  p.present(done({ owner: true, me: 0 }))
  p.poster()
  await tick()
  const old = videos[0].handlers.Load
  p.close()
  p.poster()
  await tick()
  old()
  assert.equal(p.data.videoReady, false)
  await preview(p, videos[1])
  const late = videos[1].handlers.Close
  p.unlockPoster()
  p.clearPrivate()
  late({ isEnded: true })
  assert.equal(p.data.honorUntil, 0)
  assert.equal(disk.has('black8.v1.cup.honor'), false)
})

test('广告缺失、观察器不可用或初始化失败时不留下空白位，不影响列表和海报', async t => {
  const { open, ads, observers } = setup(t)
  const read = ads.data
  t.mock.method(ads, 'data', s => ({ ...read(s), adUnit: '' }))
  const page = await open(hall)
  assert.equal(page.data.hall.length, 5)
  assert.equal(observers.length, 0)
  ads.data.mock.restore()
  wx.createIntersectionObserver = undefined
  await page.refresh()
  assert.equal(page.data.adUnit, '')
  wx.createIntersectionObserver = () => { throw new Error('unsupported') }
  const report = await open()
  assert.equal(report.data.adUnit, '')
  const { views } = mockPoster()
  wx.createRewardedVideoAd = () => { throw new Error('unsupported') }
  report.poster()
  await tick()
  assert.equal(report.data.videoReady, false)
  report.viewPoster()
  assert.equal(views.length, 1)
})

test('广告预加载的 Promise 不会主动播放，播放失败后迟到的完整观看回调不发权益', async t => {
  const { open, disk } = setup(t)
  const p = await open()
  const { videos } = mockPoster()
  const create = wx.createRewardedVideoAd
  wx.createRewardedVideoAd = opts => ({ ...create(opts), load: () => Promise.resolve() })
  p.poster()
  await tick()
  assert.equal(p.data.videoReady, true)
  const ad = videos[0]
  const close = ad.handlers.Close
  p.unlockPoster()
  assert.equal(p.data.watching, false)
  await selectGold(p)
  p.unlockPoster()
  ad.handlers.Error({ errCode: 1004 })
  close({ isEnded: true })
  assert.equal(p.data.posterKind, 'standard')
  assert.equal(p.data.honorUntil, 0)
  assert.ok(p.data.posterPath)
  assert.equal(disk.has('black8.v1.cup.honor'), false)
})
