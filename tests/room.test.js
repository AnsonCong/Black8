const test = require('node:test')
const assert = require('node:assert/strict')
const { mockDevice, launch, tap, restart } = require('./helpers')
const variants = require('../miniprogram/lib/variants')
const data = require('../miniprogram/lib/mahjong-data')
const mj = require('../miniprogram/lib/mahjong')
const local = require('../miniprogram/lib/local-room')
const view = require('../miniprogram/lib/room-view')
const { toggle } = require('../miniprogram/lib/hand-page')

const desk = query => launch('page/room/index', query)
const roomNames = ['东家', '小满', '阿橙', '阿澈']

function cardRoom(game, variant = 'manual') {
  return {
    ...variants.setup(game, variant, true), roomId: 'test-' + game, state: 'PLAYING',
    seq: 1, revision: 1, epoch: 1, handNo: 1, handCount: 0, mySeat: 1, hostSeat: 1,
    seats: roomNames.map((nickname, i) => ({ seat: i + 1, nickname, score: 0 })),
    events: [], hands: mj.empty(), createdAt: 1700000000000
  }
}

test('麻将与扑克只开联机房，不接受旧链接或本机切换，拒绝登录不落本机牌桌', async () => {
  for (const game of ['MAHJONG', 'POKER']) {
    const { disk, events } = mockDevice()
    const home = launch('page/home/index')
    home.room(tap({ game }))
    assert.equal(events.at(-1)[1], '/page/room/index?view=setup&game=' + game + '&online=1')
    const page = desk({ game, online: '0' })
    assert.equal(page.data.quickSetup, true)
    assert.equal(page.data.online, true)
    assert.equal(page.data.setup.style, 'SELF')
    assert.deepEqual(page.data.localPlayers, [])
    page.adjust(tap({ cmd: 'channel', value: 'local' }))
    assert.equal(page.data.online, true)
    await page.create()
    assert.equal(page.data.accountPanel, 'notice')
    assert.equal(page.data.termsAccepted || page.data.privacyAccepted, false)
    page.closeAccount()
    assert.equal(page.data.screen, 'setup')
    assert.equal(page.data.room, null)
    assert.throws(() => local.create(page.data.setup, roomNames), /仅支持联机/)
    assert.ok(!disk.has('zmp.v3.local.active'))
    page.onUnload()
    home.onUnload()
  }
})

test('从通用本机切换到麻将或扑克，不沿用本机称呼和统一记分', () => {
  mockDevice()
  const page = desk({ online: '1' })
  assert.equal(page.data.quickSetup, false)
  for (const game of ['MAHJONG', 'POKER']) {
    page.changeGame(tap({ game: 'GENERIC' }))
    page.adjust(tap({ cmd: 'channel', value: 'local' }))
    page.localName({ ...tap({ index: 0 }), detail: { value: '本机昵称' } })
    assert.equal(page.data.setup.style, 'HOST')
    page.changeGame(tap({ game }))
    assert.equal(page.data.setup.variant, 'manual')
    assert.equal(page.data.setup.style, 'SELF')
    assert.equal(page.data.online, true)
    assert.deepEqual(page.data.localPlayers, [])
    assert.doesNotMatch(JSON.stringify(page.data.setup), /本机昵称/)
    page.adjust(tap({ cmd: 'style', value: 'HOST' }))
    assert.equal(page.data.setup.style, 'SELF')
  }
  page.onUnload()
})

test('自定义麻将忽略旧版统一记分偏好和再开参数，旧房间仍按原方式显示', () => {
  const { disk } = mockDevice()
  const legacy = { ...cardRoom('MAHJONG'), style: 'HOST' }
  disk.set('zmp.v3.mahjong.last', 'manual')
  disk.set('zmp.v3.room.settings.MAHJONG', { variant: 'manual', style: 'HOST', capacity: 4 })
  const page = desk({ game: 'MAHJONG' })
  assert.deepEqual(page.data.setup, variants.setup('MAHJONG', 'manual', true))
  page.adjust(tap({ cmd: 'style', value: 'HOST' }))
  assert.equal(page.data.setup.style, 'SELF')
  page.openRules()
  assert.doesNotMatch(JSON.stringify(page.data.rule), /统一记分/)
  assert.match(JSON.stringify(page.data.rule), /各自记分/)
  page.back()
  page.accept(legacy, true)
  page.openRules()
  assert.match(JSON.stringify(page.data.rule), /统一记分/)
  page.back()
  page.again()
  assert.equal(legacy.style, 'HOST')
  assert.equal(page.data.setup.style, 'SELF')
  assert.equal(page.data.online, true)
  page.onUnload()
})

test('麻将四宫格在原页切换，点已选项保留当前子玩法和四川选项', () => {
  mockDevice()
  const page = desk({ game: 'MAHJONG', online: '1' })
  for (const id of ['qiao', 'qing', 'bai', 'battle', 'river', 'mcr', 'manual']) {
    page.chooseVariant(tap({ id }))
    assert.equal(page.data.screen, 'setup')
    assert.equal(page.data.options.group, data.meta[id].group)
    if (id === 'battle') {
      page.adjust(tap({ cmd: 'expand' }))
      page.adjust(tap({ cmd: 'options', field: 'base', value: 5 }))
    }
    page.chooseVariant(tap({ id }))
    assert.equal(page.data.choicesOpen, id === 'battle')
    if (id === 'battle') assert.equal(page.data.setup.options.base, 5)
    page.openRules()
    assert.equal(page.data.rule.variant, id)
    page.back()
    assert.equal(page.data.setup.variant, id)
    assert.equal(page.data.screen, 'setup')
    assert.equal(page.data.setup.style, 'SELF')
  }
  page.onUnload()
})

test('从首页和创建房间进入麻将总是选自定义，查看规则和同玩法再开保留原选择', () => {
  const { disk } = mockDevice()
  disk.set('zmp.v3.mahjong.last', 'qing')
  disk.set('zmp.v3.room.settings.MAHJONG', { variant: 'qing', style: 'SELF', capacity: 4 })
  for (const query of [{ game: 'MAHJONG', online: '1' }, { view: 'setup', online: '1' }]) {
    const page = desk(query)
    assert.equal(page.data.setup.variant, 'manual')
    assert.equal(page.data.variants[page.data.options.group].key, 'manual')
    page.selectVariant('qing')
    page.openRules()
    page.back()
    assert.equal(page.data.setup.variant, 'qing')
    if (!query.game) {
      page.changeGame(tap({ game: 'POKER' }))
      page.changeGame(tap({ game: 'MAHJONG' }))
      assert.equal(page.data.setup.variant, 'manual')
    }
    page.accept({ ...cardRoom('MAHJONG', 'qing'), state: 'FINISHED' }, true)
    page.again()
    assert.equal(page.data.setup.variant, 'qing')
    page.onUnload()
  }
  const rules = desk({ view: 'rules' })
  assert.equal(rules.data.rule.variant, 'qing')
  rules.onUnload()
  assert.equal(disk.get('zmp.v3.mahjong.last'), 'qing')
})

test('扑克人数在开房页直接切换，只沿用旧人数，旧房间的统一记分不带到新桌', () => {
  const { disk } = mockDevice()
  disk.set('zmp.v3.room.settings.POKER', { variant: 'manual', capacity: 7, style: 'HOST' })
  const page = desk({ game: 'POKER' })
  assert.equal(page.data.setup.capacity, 7)
  assert.equal(page.data.setup.style, 'SELF')
  for (const value of [2, 3, 4, 5, 6, 7, 8]) {
    page.adjust(tap({ cmd: 'capacity', value }))
    assert.equal(page.data.screen, 'setup')
    assert.equal(page.data.setup.capacity, value)
    assert.equal(page.data.setup.style, 'SELF')
    const rule = view.rules('manual', {}, page.data.setup)
    assert.equal(rule.short, value + ' 人联机 · 各自记分')
    assert.doesNotMatch(JSON.stringify(rule), /统一记分|四家|另两家|查看明细/)
    assert.equal(rule.sample.paid.length, value)
    assert.equal(rule.sample.paid.reduce((sum, player) => sum + player.n, 0), 0)
  }
  for (const value of [1, 3.5, 9, 'abc']) page.adjust(tap({ cmd: 'capacity', value }))
  assert.equal(page.data.setup.capacity, 8)
  page.setData({ busy: true })
  page.adjust(tap({ cmd: 'capacity', value: 2 }))
  assert.equal(page.data.setup.capacity, 8)
  page.setData({ busy: false })
  const legacy = { ...cardRoom('POKER'), style: 'HOST' }
  page.accept(legacy, true)
  page.openEntry(tap({}))
  assert.equal(page.data.form.type, 'VECTOR')
  page.back()
  page.again()
  assert.equal(legacy.style, 'HOST')
  assert.deepEqual(page.data.setup, variants.setup('POKER', 'manual', true))
  page.onUnload()
})

test('建房参数只读取允许的设置，取消登录不会改写偏好', async () => {
  const { disk } = mockDevice()
  const key = 'zmp.v3.room.settings.POKER'
  const invalid = { variant: 'manual', capacity: 9, style: 'abc', local: true, seats: roomNames }
  disk.set(key, invalid)
  const page = desk({ game: 'POKER' })
  assert.deepEqual(page.data.setup, variants.setup('POKER', 'manual', true))
  page.adjust(tap({ cmd: 'capacity', value: 5 }))
  page.adjust(tap({ cmd: 'style', value: 'HOST' }))
  assert.equal(page.data.setup.capacity, 5)
  assert.equal(page.data.setup.style, 'SELF')
  await page.create()
  page.closeAccount()
  assert.deepEqual(disk.get(key), invalid)
  page.onUnload()
  const prior = { base: 2, cap: 0, draw: 'fan', closed: true }
  disk.set('zmp.v3.room.settings.MAHJONG', { variant: 'battle', capacity: 8, style: 'HOST',
    options: { ...prior, events: ['本机记录'] } })
  const table = desk({ game: 'MAHJONG' })
  assert.equal(table.data.setup.variant, 'manual')
  table.selectVariant('battle')
  assert.equal(table.data.setup.style, 'SELF')
  assert.equal(table.data.setup.capacity, 4)
  assert.deepEqual(table.data.setup.options, prior)
  table.selectVariant('qiao')
  table.openRules()
  table.back()
  assert.equal(table.data.setup.variant, 'qiao')
  assert.equal(disk.has('zmp.v3.mahjong.last'), false)
  table.onUnload()
})

test('旧版麻将和扑克未结束对局可看明细，不能续写，也不影响通用本机续局', () => {
  for (const game of ['MAHJONG', 'POKER']) {
    const { disk } = mockDevice()
    const prior = { ...cardRoom(game), local: true, roomId: 'local-123', hasScore: true, hasCurrent: true,
      state: game === 'MAHJONG' ? 'REVIEW' : 'PLAYING', seq: 2, handCount: 1,
      events: [{ seq: 2, type: 'PAIR', handNo: 1, actor: 1, summary: '给分', detail: { deltas: [-3, 3, 0, 0] } }] }
    prior.seats[0].score = -3
    prior.seats[1].score = 3
    disk.set('zmp.v3.local.active', prior)
    assert.equal(local.current(), null)
    const home = launch('page/home/index')
    assert.equal(home.data.localName, '')
    const device = launch('page/device/index')
    assert.equal(device.data.draft, false)
    assert.match(device.data.reports[0].title, /未结束/)
    const old = desk({ view: 'resume', game, online: '0' })
    assert.equal(old.data.screen, 'report')
    assert.equal(old.data.room.state, 'ARCHIVED')
    assert.equal(old.data.table.ranking[0].score, 3)
    old.log()
    old.receipt(tap({ seq: 2 }))
    assert.equal(old.data.receipt.canUndo, false)
    old.onHide()
    old.onShow()
    assert.equal(old.data.screen, 'receipt')
    old.back()
    old.back()
    assert.equal(old.data.screen, 'report')
    assert.throws(() => local.command(prior, { type: 'FINISH' }), /仅供查看/)
    assert.deepEqual(local.history(), [])
    const generic = variants.setup('GENERIC', 'manual', false)
    const write = wx.setStorageSync
    wx.setStorageSync = () => { throw new Error('full') }
    assert.throws(() => local.create(generic, roomNames), /未保存/)
    wx.setStorageSync = write
    assert.deepEqual(disk.get('zmp.v3.local.active'), prior)
    const active = local.create(generic, roomNames)
    assert.deepEqual(local.current(), active)
    home.onShow()
    assert.equal(home.data.localName, '通用')
    const saved = desk({ view: 'report', id: prior.roomId, online: '0' })
    assert.equal(saved.data.screen, 'report')
    assert.deepEqual(saved.data.room.events, prior.events)
    saved.again()
    assert.equal(saved.data.online, true)
    assert.equal(saved.data.quickSetup, true)
    assert.deepEqual(saved._names, [])
    local.remove(prior.roomId)
    assert.equal(local.report(prior.roomId), null)
    assert.deepEqual(local.current(), active)
    for (const p of [saved, old, home, device]) p.onUnload()
  }
})

test('已结算本机牌桌保留历史名次，再开一桌仅携带玩法和参数', () => {
  for (const game of ['MAHJONG', 'POKER']) {
    const { disk } = mockDevice()
    const prior = { ...cardRoom(game, game === 'MAHJONG' ? 'qiao' : 'manual'),
      local: true, roomId: 'local-321', state: 'FINISHED', closedAt: 1700000010000 }
    prior.seats[3].score = 15
    prior.seats[0].score = -15
    disk.set('zmp.v3.local.history', [{ roomId: prior.roomId }])
    disk.set('zmp.v3.local.report.' + prior.roomId, prior)
    const page = desk({ view: 'report', id: prior.roomId, online: '0' })
    assert.equal(page.data.screen, 'report')
    assert.equal(page.data.table.ranking[0].nickname, roomNames[3])
    assert.equal(page.data.replayOnline, true)
    page.again()
    assert.equal(page.data.online, true)
    assert.equal(page.data.setup.variant, prior.variant)
    assert.deepEqual(page.data.localPlayers, [])
    assert.doesNotMatch(JSON.stringify(page.data.setup), /阿橙|阿澈|local-321/)
    assert.deepEqual(local.report(prior.roomId), prior)
    page.onUnload()
  }
})

test('通用本机记分结束对局可回桌修改，重启后续局，生成战报后才归档', async () => {
  const { disk } = mockDevice(new Map([['black8.v1.history', [{ id: 'old' }]]]))
  const page = desk({ game: 'GENERIC' })
  page.create()
  await page.send({ type: 'VECTOR', changes: [6, -2, -2, -2] })
  await page.action(tap({ type: 'REVIEW' }))
  assert.equal(page.data.screen, 'review')
  assert.equal(local.current().state, 'REVIEW')
  await page.action(tap({ type: 'RESUME' }))
  assert.equal(page.data.screen, 'table')
  assert.deepEqual(page.data.room.seats.map(s => s.score), [6, -2, -2, -2])
  await page.send({ type: 'NEXT' })
  page.onUnload()
  restart()
  const restored = desk({ view: 'resume' })
  assert.equal(restored.data.room.handNo, 2)
  await restored.send({ type: 'VECTOR', changes: [1, -1, 0, 0] })
  await restored.action(tap({ type: 'REVIEW' }))
  await restored.action(tap({ type: 'FINISH' }))
  assert.equal(restored.data.screen, 'report')
  assert.deepEqual(restored.data.room.seats.map(s => s.score), [7, -3, -2, -2])
  assert.equal(restored.data.room.handCount, 2)
  assert.equal(local.current(), null)
  assert.equal(local.history().length, 1)
  const report = desk({ view: 'report', id: local.history()[0].roomId })
  assert.equal(report.data.screen, 'report')
  assert.equal(report.data.table.ranking[0].seat, 1)
  assert.deepEqual(disk.get('black8.v1.history'), [{ id: 'old' }])
  report.again()
  assert.equal(report.data.online, false)
  assert.equal(report.data.localPlayers.length, 4)
  report.onUnload()
  restored.onUnload()
})

test('新导航仍可从首页一次打开所有桌球玩法，分享和冷启动可用', () => {
  const { events } = mockDevice()
  const home = launch('page/home/index')
  for (const id of ['eight', 'nine', 'snooker', 'draw']) home.pool(tap({ id }))
  assert.deepEqual(events.filter(e => e[0] === 'navigateTo').map(e => e[1]), [
    '/page/chinese8ball/index', '/page/chase9ball/index', '/page/snooker/index', '/page/ballDivide/index'
  ])
  const old = launch('page/chinese8ball/index')
  global.getCurrentPages = () => [1]
  old.back()
  assert.deepEqual(events.at(-1), ['switchTab', '/page/home/index'])
  old.onUnload()
})

test('六个桌规示例、国标检索、规则源和每笔零和', () => {
  const expected = { qiao: 1440, qing: 60, bai: 72, battle: 27, river: 28, mcr: 138 }
  require('../scripts/sync-rules').checkRules()
  assert.equal(data.groups[0].ids.join(','), 'qiao,qing,bai')
  for (const [k, result] of Object.entries(expected)) {
    const sample = mj.example(k)
    assert.equal(sample.result.error, '')
    assert.equal(sample.result.total, result)
    assert.equal(sample.result.deltas.reduce((n, x) => n + x, 0), 0)
    assert.ok(view.rules(k).list.length > 0)
  }
  const rules = view.rules('mcr')
  assert.equal(rules.list.length, 81)
  assert.equal(view.filter(rules.list, '海底', 8)[0].name, '海底捞月')
  assert.equal(view.filter(rules.list, '门清', 2)[0].name, '门前清')
  assert.ok(mj.calculate({ variant: 'mcr' }, { ...mj.draft(1), flags: ['混一色'], flowers: 8 }).error)
  const battle = mj.example('battle', { base: 2, draw: 'fan', cap: 4, closed: true })
  assert.equal(battle.result.total, 96)
  assert.equal(battle.result.fan, 7)
})

test('上海敲麻仅新记胡牌时默认已敲听，取消后保留选择，零花与有花分别计分', async () => {
  mockDevice()
  const page = desk()
  page.accept(cardRoom('MAHJONG', 'qiao'), true)
  page.chooseSeat(tap({ seat: 3 }))
  assert.deepEqual(page.data.form.flags, ['已敲听'])
  assert.equal(page.data.knocked, true)
  assert.equal(page.data.preview.fan, 0)
  assert.deepEqual(page.data.preview.deltas, [-100, -100, 300, -100])
  assert.match(page.data.counters[0].sub, /无花果.*100/)
  const flag = value => page.changeEntry(tap({ cmd: 'flag', value }))
  flag('天敲')
  flag('已敲听')
  assert.deepEqual(page.data.form.flags, [])
  page.openRules()
  page.back()
  page.changeEntry(tap({ cmd: 'method', value: 'shoot' }))
  assert.equal(page.data.knocked, false)
  assert.equal(page.data.preview.error, '请确认已敲听')
  page.previewEntry()
  assert.equal(page.data.screen, 'entry')
  page.back()
  page.openEntry(tap({}))
  assert.deepEqual(page.data.form.flags, ['已敲听'])
  const flower = () => page.changeEntry(tap({ cmd: 'count', field: 'flowers', delta: 1 }))
  flower()
  assert.equal(page.data.preview.error, '普通牌按二摸三铳')
  flower()
  assert.deepEqual(page.data.preview.deltas, [90, -30, -30, -30])
  assert.doesNotMatch(page.data.counters[0].sub, /无花果/)
  page.previewEntry()
  assert.equal(page.data.screen, 'preview')
  const writes = []
  page.send = async input => { writes.push(input); return true }
  await page.submitEntry()
  assert.equal(writes.length, 1)
  assert.deepEqual(mj.calculate(page.data.room, writes[0]).deltas, [90, -30, -30, -30])
  page.onUnload()
})

test('四川联机已记的杠和胡牌分开算，查看规则后预览仍然准确', () => {
  mockDevice()
  const page = desk()
  page.accept(cardRoom('MAHJONG', 'battle'), true)
  assert.equal(page.data.screen, 'table')
  page.openEntry(tap({ type: 'KONG', seat: 3 }))
  page.previewEntry()
  assert.deepEqual(page.data.preview.deltas, [-2, -2, 6, -2])
  const kong = { seat: 3, kind: page.data.form.kong }
  page.accept({ ...page.data.room, revision: 2, seq: 2, hands: { won: [], kongs: [kong] } }, true)
  page.chooseSeat(tap({ seat: 3 }))
  assert.equal(page.data.ownKong, true)
  for (const value of ['清一色', '杠上花', '海底', '门清']) page.changeEntry(tap({ cmd: 'flag', value }))
  assert.equal(page.data.preview.total, 27)
  assert.equal(page.data.preview.lines.length, 6)
  page.openRules()
  page.setRuleTab(tap({ index: 1 }))
  page.back()
  assert.equal(page.data.screen, 'entry')
  assert.equal(page.data.preview.total, 27)
  assert.deepEqual(page.data.preview.deltas, [-9, -9, 27, -9])
  page.onUnload()
})

test('打开的明细实时显示昵称和撤回状态，跨局始终使用原局号', () => {
  mockDevice()
  const page = desk({ online: '1', game: 'POKER' })
  const event = { type: 'PAIR', handNo: 1, actor: 1, seq: 2, summary: '1 号 → 2 号 3 分',
    createdAt: Date.now(), detail: { deltas: [-3, 3, 0, 0] } }
  const room = { ...variants.setup('POKER', 'manual', true), roomId: 'room', revision: 2,
    seq: 2, handNo: 1, mySeat: 1, hostSeat: 1, state: 'PLAYING', events: [event],
    seats: roomNames.map((nickname, i) => ({ seat: i + 1, nickname, score: event.detail.deltas[i] })) }
  page.accept(room, true)
  page.log()
  page.receipt(tap({ seq: 2 }))
  assert.equal(page.data.receipt.canUndo, true)
  const seats = room.seats.map(s => s.seat === 2 ? { ...s, nickname: '雨水' } : s)
  page.accept({ ...room, seats, revision: 3 }, false)
  assert.equal(page.data.receipt.title, '1 号 东家 → 2 号 雨水 3 分')
  assert.equal(page.data.receipt.paid[1].nickname, '雨水')
  page.accept({ ...room, seats, revision: 4, seq: 3, events: [{ ...event, reversed: true }] }, false)
  assert.equal(page.data.receipt.reversed, true)
  assert.equal(page.data.receipt.canUndo, false)
  page.back()
  page.accept({ ...room, seats, revision: 5, seq: 4, handNo: 2 }, false)
  assert.equal(page.data.historyItems[0].summary, '1 号 东家 → 2 号 雨水 3 分')
  page.receipt(tap({ seq: 2 }))
  assert.equal(page.data.receipt.handNo, 1)
  assert.equal(page.data.receipt.canUndo, false)
  page.onUnload()
})

test('各自记分没有杠牌数据时，记一笔和更新草稿都传布尔值', () => {
  mockDevice()
  for (const game of ['MAHJONG', 'POKER', 'GENERIC']) {
    const page = desk({ online: '1', game })
    const room = { ...variants.setup(game, 'manual', true), roomId: game, revision: 2,
      seq: 1, handNo: 1, mySeat: 1, hostSeat: 1, state: 'PLAYING', events: [],
      seats: roomNames.map((nickname, i) => ({ seat: i + 1, nickname, score: 0 })) }
    page.accept(room, true)
    page.openEntry(tap({ seat: 2 }))
    assert.equal(page.data.ownKong, false)
    page.updateDraft({ ...page.data.form, points: '5' })
    assert.equal(page.data.ownKong, false)
    assert.deepEqual(page.data.preview.deltas, [-5, 5, 0, 0])
    page.onUnload()
  }
})

function directScoreTest(description, run) {
  for (const game of ['POKER', 'GENERIC']) test(variants.labels[game] + description, () => run(game))
}

test('通用本机两人之间记分需选明双方，改为给分人时不猜收分人，点记录后可撤回', async () => {
  mockDevice()
  const page = desk({ game: 'GENERIC' })
  page.adjust(tap({ cmd: 'style', value: 'SELF' }))
  page.create()
  page.chooseSeat(tap({ seat: 2 }))
  assert.equal(page.data.form.from, 0)
  const person = (field, value) => page.changeEntry(tap({ cmd: 'person', field, value }))
  person('from', 1)
  page.changeEntry(tap({ cmd: 'points', value: 10 }))
  person('from', 2)
  assert.equal(page.data.form.seat, 0)
  assert.equal(page.data.preview.error, '请选择收分人')
  await page.submitEntry()
  assert.equal(page.data.room.events.length, 0)
  person('seat', 4)
  await page.submitEntry()
  assert.equal(page.data.screen, 'table')
  assert.deepEqual(page.data.room.seats.map(p => p.score), [0, -10, 0, 10])
  page.receipt(tap({ seq: page.data.room.seq }))
  assert.equal(page.data.receipt.canUndo, true)
  assert.equal(await page.send({ type: 'REVERSE', targetSeq: page.data.receipt.seq }), true)
  assert.deepEqual(page.data.room.seats.map(p => p.score), [0, 0, 0, 0])
  page.onUnload()
})

directScoreTest('各自记分不默认选多人桌的收分人，无效分数不提交，别人记分不清空草稿，换局清空', async game => {
  mockDevice()
  const page = desk({ online: '1', game })
  const room = { ...variants.setup(game, 'manual', true), roomId: game, revision: 1,
    seq: 1, handNo: 1, epoch: 1, mySeat: 3, hostSeat: 1, state: 'PLAYING', events: [],
    seats: roomNames.map((nickname, i) => ({ seat: i + 1, nickname, score: 0 })) }
  page.accept(room, true)
  const writes = []
  page.send = async action => { writes.push(action); return true }
  page.openEntry(tap({}))
  assert.equal(page.data.form.from, 3)
  assert.equal(page.data.form.seat, 0)
  page.changeEntry(tap({ cmd: 'person', field: 'from', value: 2 }))
  assert.equal(page.data.form.from, 3)
  page.changeEntry(tap({ cmd: 'person', field: 'seat', value: 1 }))
  const input = value => page.changeEntry({ ...tap({ cmd: 'value' }), detail: { value } })
  for (const value of ['', '0', '-1', '1.5', '10000', 'abc']) {
    input(value)
    await page.submitEntry()
    assert.ok(page.data.preview.error)
  }
  assert.equal(writes.length, 0)
  input('9999')
  const next = { ...room, seq: 2, revision: 2 }
  page.accept(next, false)
  assert.equal(page.data.screen, 'entry')
  assert.equal(page.data.preview.fromLabel, '我')
  assert.equal(page.data.preview.toLabel, '1 号 东家')
  await page.submitEntry()
  assert.deepEqual(writes, [{ type: 'PAIR', seat: 1, points: 9999 }])
  page.accept({ ...next, seq: 3, revision: 3, handNo: 2, epoch: 2 }, false)
  assert.equal(page.data.screen, 'table')
  assert.equal(page.data.form, null)
  await page.submitEntry()
  assert.equal(writes.length, 1)
  page.onUnload()
})

directScoreTest('两人桌可以直接填写分数，失去代记权限时不会改成本人扣分', game => {
  mockDevice()
  const page = desk({ online: '1', game })
  const seats = roomNames.map((nickname, i) => ({ seat: i + 1, nickname, score: 0, proxy: i === 2 }))
  const room = { ...variants.setup(game, 'manual', true), roomId: 'pair', revision: 1,
    seq: 1, handNo: 1, epoch: 1, mySeat: 1, hostSeat: 1, state: 'PLAYING', events: [], seats }
  page.accept({ ...room, capacity: 2, seats: seats.slice(0, 2) }, true)
  page.openEntry(tap({}))
  assert.equal(page.data.form.seat, 2)
  page.accept({ ...room, roomId: 'mixed' }, true)
  page.chooseSeat(tap({ seat: 1 }))
  assert.equal(page.data.form.from, 3)
  page.changeEntry(tap({ cmd: 'points', value: 2 }))
  page.accept({ ...room, roomId: 'mixed', revision: 2, seq: 2, hostSeat: 2 }, false)
  assert.equal(page.data.form, null)
  assert.equal(page.data.screen, 'table')
  page.onUnload()
})

test('通用本机一次记全桌，分数不平衡时不会写入，平衡后直接记录', async () => {
  mockDevice()
  const page = desk({ game: 'GENERIC' })
  page.create()
  page.openEntry(tap({}))
  const input = (index, value) => page.changeEntry({ ...tap({ cmd: 'value', index }), detail: { value } })
  input(0, '-20')
  await page.submitEntry()
  assert.equal(page.data.room.events.length, 0)
  assert.equal(page.data.screen, 'entry')
  input(2, '20')
  await page.submitEntry()
  assert.deepEqual(page.data.room.seats.map(p => p.score), [-20, 0, 20, 0])
  assert.equal(page.data.screen, 'table')
  page.onUnload()
})

test('八球按实际胜局编号，撤销、重记和战报明细保留正确的局次和单位', () => {
  mockDevice()
  const page = desk({ online: '1', game: 'EIGHT' })
  const rack = (seq, actor) => ({ type: 'RACK', seq, actor, handNo: 1, summary: actor + ' 号赢一局',
    detail: { deltas: actor === 1 ? [1, 0] : [0, 1] } })
  const room = { ...variants.setup('EIGHT', 'manual', true), roomId: 'eight', revision: 5,
    seq: 5, handNo: 1, handCount: 2, mySeat: 1, hostSeat: 1, state: 'PLAYING',
    events: [rack(5, 2), rack(4, 1)],
    seats: roomNames.slice(0, 2).map((nickname, i) => ({ seat: i + 1, nickname, score: 1 })) }
  page.accept(room, true)
  assert.equal(page.data.table.recent.sub, '第 2 局 · 2 号记录')
  assert.equal(page.data.table.last.seq, 5)
  page.receipt(tap({ seq: 5 }))
  assert.equal(page.data.receipt.handNo, 2)
  assert.equal(page.data.receipt.unit, '局')
  assert.equal(page.data.receipt.totalText, '+1')
  assert.equal(page.data.receipt.canUndo, true)
  const undo = { type: 'POOL_UNDO', seq: 6, targetSeq: 5, actor: 2, handNo: 1, summary: '撤回第 5 笔',
    detail: { deltas: [0, -1] } }
  const after = { ...room, revision: 6, seq: 6, handCount: 1, events: [undo, ...room.events] }
  page.accept(after, false)
  assert.equal(page.data.receipt.handNo, 2)
  assert.equal(page.data.receipt.reversed, true)
  assert.equal(page.data.receipt.canUndo, false)
  assert.equal(page.data.table.last.seq, 4)
  page.receipt(tap({ seq: 6 }))
  assert.equal(page.data.receipt.totalText, '-1')
  page.accept({ ...room, revision: 7, seq: 7, events: [rack(7, 2), ...after.events] }, true)
  assert.deepEqual(page.data.table.events.map(e => e.displayHand), [2, 2, 2, 1])
  assert.equal(page.data.table.events[2].sub, '第 2 局 · 已撤回')
  assert.equal(room.events[0].reversed, undefined)
  const finish = { type: 'FINISH', seq: 11, handNo: 1, actor: 1, detail: {}, summary: '生成战报' }
  page.accept({ ...room, revision: 11, seq: 11, state: 'FINISHED', events: [finish, ...room.events] }, false)
  assert.equal(page.data.table.events[0].sub, '共 2 局 · 1 号记录')
  assert.equal(page.data.table.recent.displayHand, 2)
  page.onUnload()
})

test('八球明细跨页和收到新一局后，已打开的历史回执不跳号', async t => {
  mockDevice()
  const page = desk({ online: '1', game: 'EIGHT' })
  const api = require('../miniprogram/lib/online')
  const original = api.call
  t.after(() => { api.call = original; page.onUnload() })
  const rack = n => ({ seq: n + 3, handNo: 1, actor: 1, type: 'RACK', summary: '1 号赢一局', detail: { deltas: [1, 0] } })
  const events = Array.from({ length: 32 }, (_, i) => rack(32 - i))
  const room = { ...variants.setup('EIGHT', 'manual', true), roomId: 'test', options: { target: 0 },
    state: 'PLAYING', revision: 35, seq: 35, handNo: 1, handCount: 32, hostSeat: 1, mySeat: 2,
    events: events.slice(0, 30), seats: [{ seat: 1, nickname: '一', score: 32 }, { seat: 2, nickname: '二', score: 0 }] }
  page.accept(room, true)
  page.log()
  assert.equal(page.data.more, true)
  api.call = async (method, path) => {
    assert.equal(method, 'GET')
    assert.equal(path, '/rooms/test/events?before=6')
    return events.slice(30)
  }
  await page.moreItems()
  assert.equal(page.data.historyItems.length, 32)
  assert.equal(page.data.more, false)
  page.receipt(tap({ seq: 5 }))
  assert.equal(page.data.receipt.handNo, 2)
  page.accept({ ...room, revision: 36, seq: 36, handCount: 33, events: [rack(33), ...events.slice(0, 29)] }, false)
  assert.equal(page.data.receipt.handNo, 2)
  assert.deepEqual(page.data.historyItems.map(item => item.displayHand), Array.from({ length: 33 }, (_, i) => 33 - i))
})

test('本机自定义记分阻止错分，断电和存储异常不删除旧档', () => {
  mockDevice()
  let room = local.create(variants.setup('GENERIC', 'manual', false), roomNames)
  const initial = structuredClone(room)
  assert.throws(() => local.command(room, { type: 'VECTOR', changes: [-1, 1, 1, 1] }))
  assert.deepEqual(local.current(), initial)
  room = local.command(room, { type: 'VECTOR', changes: [-3, 1, 1, 1] })
  assert.throws(() => local.command(initial, { type: 'CANCEL' }))
  room = local.command(room, { type: 'REVIEW' })
  const save = wx.setStorageSync
  wx.setStorageSync = (k, v) => {
    if (k.endsWith('.history')) throw new Error('full')
    save(k, v)
  }
  assert.throws(() => local.command(room, { type: 'FINISH' }))
  assert.equal(local.current().roomId, room.roomId)
  assert.equal(local.history().length, 0)
  wx.setStorageSync = save
  local.command(room, { type: 'FINISH' })
  assert.equal(local.history().length, 1)
})

test('联机国标番种选择和包含关系会保留明确的解释', () => {
  mockDevice()
  const page = desk()
  page.accept(cardRoom('MAHJONG', 'mcr'), true)
  page.chooseSeat(tap({ seat: 3 }))
  page.showCatalog()
  page.filterCatalog({ currentTarget: { dataset: {} }, detail: { value: '清一色' } })
  page.changeEntry(tap({ cmd: 'flag', value: '清一色' }))
  page.openRules()
  page.back()
  assert.equal(page.data.query, '清一色')
  page.changeEntry(tap({ cmd: 'flag', value: '无字' }))
  assert.equal(page.data.preview.total, 99)
  assert.match(page.data.preview.ignored.join(''), /清一色/)
  page.changeEntry(tap({ cmd: 'flag', value: '混一色' }))
  assert.ok(!page.data.form.flags.includes('清一色'))
  const form = mj.draft(3)
  toggle('battle', form, '金钩钓')
  assert.deepEqual(form.flags, ['大对子', '金钩钓'])
})

test('新房间分享只在等待中携带邀请，分球松手后迟到的私有响应不渲染', async () => {
  mockDevice()
  const page = desk({ online: '1', game: 'DRAW' })
  const room = { ...variants.setup('DRAW', 'manual', true), roomId: 'room', revision: 1,
    handNo: 0, hostSeat: 1, mySeat: 1, state: 'WAITING',
    seats: roomNames.slice(0, 3).map((nickname, i) => ({ seat: i + 1, nickname, score: 0 })),
    invite: { scene: 'abcdefghijklmnopqrstuv', expiresAt: Date.now() + 30000 } }
  page.accept(room, true)
  const inviteButton = { from: 'button', target: { dataset: { kind: 'invite' } } }
  assert.match(page.onShareAppMessage(inviteButton).path, /scene=/)
  assert.equal(page.onShareAppMessage({ from: 'menu' }).path, '/page/home/index')
  page.accept({ ...room, handNo: 1, revision: 2, state: 'PLAYING', board: { seen: [] } }, true)
  assert.doesNotMatch(page.onShareAppMessage(inviteButton).path, /scene=/)
  const api = require('../miniprogram/lib/online')
  const call = api.call
  try {
    let finish
    api.call = () => new Promise(resolve => { finish = resolve })
    page._roomId = room.roomId
    const seeing = page.showBalls()
    page.hideBalls()
    finish({ roomId: room.roomId, seat: 1, round: 1, balls: [1, 2, 3, 4, 5] })
    await seeing
    assert.deepEqual(page.data.balls, [])
  } finally { api.call = call }
})

test('未配置云托管时不发起微信登录和网络请求，本机入口可用', t => {
  restart()
  t.after(restart)
  Object.assign(require('../miniprogram/lib/cloud-config'), { env: '', local: false })
  const { events } = mockDevice()
  wx.login = () => assert.fail('unexpected login')
  wx.request = () => assert.fail('unexpected network')
  const page = desk({ online: '1' })
  page.create()
  assert.ok(events.some(item => item[0] === 'modal' && item[1].title === '暂未开放联机'))
  for (const game of ['MAHJONG', 'POKER']) {
    page.changeGame(tap({ game }))
    page.adjust(tap({ cmd: 'channel', value: 'local' }))
    page.create()
    assert.equal(page.data.online, true)
    assert.equal(page.data.room, null)
    assert.equal(local.current(), null)
  }
  page.changeGame(tap({ game: 'GENERIC' }))
  page.adjust(tap({ cmd: 'channel', value: 'local' }))
  page.create()
  assert.equal(page.data.room.state, 'PLAYING')
})
