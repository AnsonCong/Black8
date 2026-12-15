const assert = require('node:assert/strict')
const test = require('node:test')
const { mockDevice, launch, restart, tap } = require('./helpers')
const { now, room, cupRecord } = require('./cup-fixtures')
const stats = require('../miniprogram/lib/insights')

test('个人入口采用最近的结算玩法，战绩快捷入口优先采用筛选', () => {
  const items = [room(0, 'MAHJONG', 1, -1, { variant: 'qiao' }), room(1, 'NINE'), cupRecord(), room(4, 'POKER')]
    .sort((a, b) => b.closedAt - a.closedAt)
  const spec = stats.initial(items)
  assert.equal(spec.category, 'MAHJONG')
  assert.equal(stats.analyze(items, spec, now).view.title, '上海敲麻')
  const pool = stats.initial(items, { category: 'pool', scope: 'day' })
  assert.equal(pool.category, 'pool')
  assert.match(pool.key, /九球/)
  const cup = stats.initial(items, { category: 'pool', scope: 'cup' })
  assert.equal(cup.key, 'EIGHT')
  assert.equal(stats.analyze(items, cup, now).view.count, 1)
  assert.equal(stats.analyze(items, { ...cup, key: 'SNOOKER' }, now).view.count, 0)
})

test('赛事战绩一届一张，轮空、弃权不计胜率，同名账号和代记人员不混合', () => {
  const cup = cupRecord()
  const same = room(1, 'EIGHT', 0, 3)
  const other = room(2, 'EIGHT', 1, 1)
  other.players[0] = { no: 1, name: '同名', peer: 'b', score: 1 }
  const proxy = room(3, 'EIGHT', 4, 0)
  delete proxy.players[0].peer
  const items = [cup, same, other, proxy]
  const info = stats.card(cup)
  assert.equal(info.path.length, 3)
  assert.equal(info.score, '冠军')
  const { rows, view } = stats.analyze(items, stats.initial(items), now)
  assert.equal(rows.length, 4)
  assert.equal(view.main, '50%')
  assert.deepEqual(view.cups, { count: 1, gold: 1, silver: 0, byes: 1, forfeits: 1 })
  assert.equal(view.peers.length, 2)
  assert.equal(view.peers[0].name, '同名')
  assert.equal(view.peers[0].count, 2)
  assert.deepEqual(stats.drill(rows, 'a').map(r => r.id), [cup.id, same.id])
  assert.equal(stats.drill(rows, 'finals').length, 1)
  assert.equal(stats.drill(rows, 'early').length, 0)
})

test('不同麻将桌规和底分分开统计，同期只汇总本人的有效胡牌、点炮与分数', () => {
  const mahjong = { wins: 2, draws: 1, paid: 3, bestFan: 4 }
  const items = [room(0, 'MAHJONG', 40, 0, { variant: 'battle', options: { base: 5 }, mahjong }),
    room(1, 'MAHJONG', -10, 0, { variant: 'battle', options: { base: 5 }, mahjong }),
    room(2, 'MAHJONG', 100, 0, { variant: 'battle', options: { base: 1 }, mahjong }),
    room(3, 'MAHJONG', 100, 0, { variant: 'mcr', mahjong })]
  const spec = stats.initial(items)
  const { view } = stats.analyze(items, spec, now)
  assert.equal(view.games.length, 3)
  assert.equal(view.main, '+30')
  assert.equal(view.count, 2)
  assert.deepEqual(view.mahjong, { wins: 4, draws: 2, paid: 6, best: 4 })
  assert.deepEqual(view.trend.map(d => d.value), [-10, 40])
  assert.deepEqual(stats.analyze(items, { ...spec, metric: 1 }, now).view.trend.map(d => d.value), [-10, 30])
})

test('近 7 天按北京时间自然日，通用不合计得分，累计趋势保留早于最近 10 场的基数', () => {
  const list = Array.from({ length: 13 }, (_, i) => room(i, 'POKER', i + 1))
  const spec = stats.initial(list)
  const { view } = stats.analyze(list, { ...spec, metric: 1 }, now)
  assert.equal(view.trend.length, 10)
  assert.equal(view.trend[9].value, 91)
  assert.equal(view.days, 13)
  assert.equal(stats.analyze(list, { ...spec, period: 0 }, now).view.count, 7)
  const generic = list.map(r => ({ ...r, game: 'GENERIC' }))
  const active = stats.analyze(generic, stats.initial(generic), now).view
  assert.deepEqual(active.trend, [])
  assert.equal(active.main, '13 天')
  assert.equal(active.mainText, '活跃天数')
})

test('斯诺克区分局差和分差，手工录入赛果不凭空产生最高单杆', () => {
  const items = [{ ...cupRecord(), game: 'SNOOKER' }, room(1, 'SNOOKER', 70, 12, { best: 57 })]
  const spec = stats.initial(items)
  const { view } = stats.analyze(items, { ...spec, metric: 1 }, now)
  assert.equal(view.mixedUnits, true)
  assert.equal(view.metric, 0)
  assert.equal(view.best, '57')
  assert.equal(stats.analyze(items, { ...spec, scope: 'cup' }, now).view.best, '')
  assert.equal(stats.analyze(items, { ...spec, scope: 'day', metric: 1 }, now).view.trend[0].value, 58)
})
test('拉取按双游标翻页，取消后不挂载旧账号数据，战绩页仅显示联机记录', async () => {
  restart()
  const api = require('../miniprogram/lib/online')
  const records = require('../miniprogram/lib/records')
  const { events } = mockDevice(new Map([['black8.v1.history', [room(8)]]]))
  let pageNo = 0
  api.ready = () => true
  api.login = async () => ({ accountScope: 'account-a' })
  api.call = async (method, path, data, key, scope) => {
    assert.equal(scope, 'account-a')
    pageNo++
    if (path === '/records') return { items: [room(0)], now, more: true }
    assert.equal(path, '/records?beforeTime=' + now + '&beforeId=room-0')
    return { items: [room(1, 'POKER')], now, more: false }
  }
  assert.equal((await records.read('account-a')).items.length, 2)
  assert.equal(pageNo, 2)
  const page = launch('page/history/index')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(page.data.total, 2)
  page.filterTab(tap({ field: 'category', key: 'POKER' }))
  page.analyze()
  assert.match(events.at(-1)[1], /category=POKER/)
  page.onHide()
  assert.equal(page.data.records.length, 0)
  page.onShow()
  page.onHide()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(page.data.records.length, 0)
  assert.equal(page._rows.length, 0)
  const data = launch('page/insights/index')
  await new Promise(resolve => setImmediate(resolve))
  data.drill(tap({ key: 'a', title: '上一位用户的对手' }))
  assert.equal(data.data.details.title, '上一位用户的对手')
  data.onHide()
  api.login = async () => ({ accountScope: 'account-b' })
  api.call = async () => ({ items: [room(1, 'POKER')], now, more: false })
  data.onShow()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(data.data.details, null)
  assert.equal(data._drill, null)
  assert.equal(data.data.category, 'POKER')
  assert.doesNotMatch(JSON.stringify(data.data), /上一位用户的对手/)
  restart()
})
