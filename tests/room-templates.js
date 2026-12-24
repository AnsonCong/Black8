const assert = require('node:assert/strict')
const { tap } = require('./helpers')
const variants = require('../miniprogram/lib/variants')
const rules = require('../miniprogram/lib/mahjong-data')
const mj = require('../miniprogram/lib/mahjong')
const view = require('../miniprogram/lib/room-view')

function directEntry(page, room, check) {
  function record(enabled, from, to) {
    const controls = check(1, 0)
    const choices = field => controls.filter(n => n.attr['data-field'] === field).map(n => n.attr['data-value'])
    assert.deepEqual(choices('from'), from)
    assert.deepEqual(choices('seat'), to)
    assert.equal(controls.some(n => n.attr.bindtap === 'previewEntry'), false)
    const button = controls.filter(n => n.attr.bindtap === 'submitEntry')
    assert.equal(button.length, 1)
    assert.equal(!!button[0].attr.disabled, !enabled)
    const label = button[0].children.join('')
    assert.match(label, /^记录/)
    if (enabled && page.data.form.type === 'PAIR') assert.equal(label, '记录 10 分')
  }
  const points = tap({ cmd: 'points', value: 10 })
  for (let mySeat = 1; mySeat <= 4; mySeat++) {
    page.accept({ ...room, mySeat }, true)
    const others = [1, 2, 3, 4].filter(n => n !== mySeat)
    page.openEntry(tap({}))
    record(false, [], others)
    page.changeEntry(points)
    record(false, [], others)
    page.changeEntry(tap({ cmd: 'person', field: 'seat', value: others[0] }))
    record(true, [], others)
    page.setData({ busy: true })
    record(false, [], others)
    page.setData({ busy: false, unresolved: true })
    record(false, [], others)
    page.setData({ unresolved: false, connection: '重连中' })
    record(false, [], others)
    page.setData({ connection: '已同步' })
  }
  const seats = room.seats.map(p => ({ ...p, proxy: p.seat > 2 }))
  page.accept({ ...room, seats }, true)
  page.chooseSeat(tap({ seat: 1 }))
  page.changeEntry(points)
  record(false, [1, 3, 4], [1, 2, 3, 4])
  page.changeEntry(tap({ cmd: 'person', field: 'from', value: 3 }))
  record(true, [1, 3, 4], [1, 2, 3, 4])
  page.accept({ ...room, mySeat: 2, seats }, true)
  page.chooseSeat(tap({ seat: 4 }))
  page.changeEntry(points)
  record(true, [], [1, 3, 4])
  page.accept({ ...room, style: 'HOST' }, true)
  page.openEntry(tap({}))
  page.changeEntry({ ...tap({ cmd: 'value', index: 0 }), detail: { value: '-10' } })
  record(false, [], [])
  page.changeEntry({ ...tap({ cmd: 'value', index: 1 }), detail: { value: '10' } })
  record(true, [], [])
  page.accept(room, true)
}

module.exports = function exercise(page, check) {
  for (const id of Object.keys(rules.meta)) {
    page.chooseVariant(tap({ id }))
    check()
    page.openRules()
    check()
    page.setRuleTab(tap({ index: 1 }))
    check()
    page.setRuleTab(tap({ index: 2 }))
    check()
    page.back()
  }
  for (const screen of ['loading', 'join', 'request', 'recover', 'closed']) {
    page.setData({ screen })
    check()
  }
  page.setData({ screen: 'join', code: '012345' })
  check()
  page.setData({ code: '', scene: 'abcde12345abcde12345_-' })
  check()
  page.changeCode()
  for (const key of ['battle', 'qiao', 'qing', 'bai', 'river', 'mcr', 'manual', 'POKER', 'GENERIC', 'EIGHT', 'NINE', 'SNOOKER', 'DRAW']) {
    const game = rules.meta[key] ? 'MAHJONG' : key
    const config = variants.setup(game, key, true)
    page.setData({ room: null, screen: 'setup' })
    page.updateSetup(config, true)
    check()
    if (variants.isOnlineCardGame(game)) {
      page.setData({ quickSetup: true })
      for (const night of [true, false]) {
        page.setData({ night })
        check()
        if (game === 'POKER') {
          for (const value of page.data.counts) {
            page.adjust(tap({ cmd: 'capacity', value }))
            assert.equal(page.data.setup.capacity, value)
            check()
          }
        } else if (key === 'battle') {
          page.adjust(tap({ cmd: 'expand' }))
          assert.ok(check().some(n => n.attr['data-field'] === 'base'))
          page.adjust(tap({ cmd: 'expand' }))
        }
      }
      page.setData({ accountBusy: true })
      check()
      page.setData({ accountBusy: false, quickSetup: false })
    }
    const seats = Array.from({ length: config.capacity }, (_, i) => ({ seat: i + 1, nickname: '用户' + (i + 1), score: 0 }))
    const sample = game === 'MAHJONG' && key !== 'manual' ? mj.example(key, config.options) : null
    const room = {
      ...config, roomId: 'sample-' + key, handNo: 1, handCount: 1, state: 'WAITING', revision: 1,
      mySeat: 1, hostSeat: 1, invite: { code: '012345', scene: 'abcde12345abcde12345_-', expiresAt: Date.now() + 60000 },
      applications: [{ requestId: 'test-entry', nickname: '朋友' }],
      seats, hasCurrent: true, hasScore: true, ...(sample ? { hands: sample.room.hands } : {}),
      events: [{ seq: 1, type: 'PAIR', actor: 1, handNo: 1, summary: '记分', detail: { deltas: seats.map(() => 0) } }],
      board: { on: 1, reds: 15, best: [0, 0], turn: 1, run: 0, seen: [], afterFoul: true }
    }
    if (game === 'EIGHT') {
      seats[0].score = 1
      room.board = { breaker: 1, end: false }
      room.events = [{ seq: 1, type: 'RACK', actor: 1, handNo: 1, summary: '1 号赢一局',
        detail: { seat: 1, deltas: [1, 0] } }]
    }
    page.accept({ ...room, seats: seats.slice(0, 1) }, true)
    assert.ok(check().some(n => n.attr.bindtap === 'showCode'))
    page.setData({ qr: { kind: 'loading' } })
    assert.ok(check().some(n => n.attr.bindtap === 'useRoomCode'))
    page.useRoomCode()
    assert.equal(page.data.qr.kind, 'room')
    assert.ok(check().some(n => n.attr.bindtap === 'viewApplications'))
    page.accept({ ...room, mySeat: 2, invite: undefined }, true)
    assert.ok(!check().some(n => n.attr.bindtap === 'showCode'))
    page.accept(room, true)
    check()
    page.setData({ seatAvatars: { 1: '/assets/balls/1.png' } })
    check()
    room.state = 'PLAYING'
    page.accept({ ...room, mySeat: 2 }, true)
    check()
    page.accept({ ...room, hasScore: false, hasCurrent: false, events: [] }, true)
    check()
    if (key === 'battle') {
      page.accept({ ...room, mySeat: 2, events: [{ ...room.events[0], actor: 2, createdAt: Date.now() }] }, true)
      assert.ok(check().some(n => n.attr['data-type'] === 'REVERSE' && !n.attr.disabled))
      page.accept({ ...room, handNo: 2, hasCurrent: false }, true)
      check()
      page.setData({ busy: true, night: true })
      check()
      page.setData({ busy: false, night: false })
    }
    if (key === 'mcr') {
      page.accept({ ...room, hands: { won: [1], kongs: [] } }, true)
      assert.ok(check().some(n => n.attr.class === 'hand-log'))
    }
    page.accept(room, true)
    check()
    page.setData({ seatAvatars: { 1: '/assets/balls/1.png' } })
    check()
    if (game === 'EIGHT') {
      page.accept({ ...room, handCount: 5, seats: [{ ...seats[0], score: 5 }, seats[1]],
        board: { breaker: 1, end: true } }, true)
      check()
      page.accept(room, true)
    }
    const toolbar = check()
    if (page.data.table.cards) {
      const rulesButton = toolbar.find(n => n.children.join('') === '规则 ›')
      assert.ok(rulesButton, '牌桌缺少规则入口')
      page[rulesButton.attr.bindtap](tap({}))
      assert.equal(page.data.screen, 'rules')
      assert.equal(page.data.rule.variant, room.variant)
      assert.ok(check().some(n => n.attr.bindtap === 'setRuleTab'))
      page.back()
      assert.equal(page.data.screen, 'table')
    }
    const menu = toolbar.find(n => n.attr.ariaLabel === '管理房间')
    assert.ok(menu, '联机牌桌缺少房间管理入口')
    page[menu.attr.bindtap](tap({}))
    assert.equal(page.data.screen, 'manage')
    assert.ok(check().some(n => n.attr.bindtap === 'editProfile'))
    page.back()
    assert.equal(page.data.screen, 'table')
    if (key === 'DRAW') {
      page.setData({ balls: [1, 3, 5, 7, 15] })
      check()
      page.hideBalls()
      continue
    }
    page.setData({ adAllowed: true, connection: '已同步' })
    check(1)
    page.onHide()
    check(1, 0)
    page.onShow()
    check(1)
    page.setData({ accountPanel: 'name' })
    check(1, 0)
    page.setData({ accountPanel: '' })
    check(1)
    page.adError({ detail: { errCode: 1004 } })
    check(1, 0)
    page.adLoad()
    check(1)
    page.setData({ connection: '重连中' })
    check(1, 0)
    page.setData({ connection: '已同步', unresolved: true })
    check(1, 0)
    page.setData({ unresolved: false })
    page.manage()
    check(1, 0)
    page.back()
    check(1)
    if (sample) {
      page.openEntry(tap({ type: 'HU', seat: 3 }))
      const controls = check(1, 0)
      const knock = controls.find(n => n.attr['data-value'] === '已敲听')
      assert.equal(!!knock, key === 'qiao')
      if (knock) {
        assert.ok(knock.children.some(n => n.attr && n.attr.class.includes('ticked')))
        assert.ok(!controls.find(n => n.attr.bindtap === 'previewEntry').attr.disabled)
        page.changeEntry(tap({ cmd: 'flag', value: '已敲听' }))
        assert.ok(check(1, 0).find(n => n.attr.bindtap === 'previewEntry').attr.disabled)
      }
      page.updateDraft(sample.form)
      check(1, 0)
      if (key === 'mcr') {
        page.showCatalog()
        check(1, 0)
        page.back()
      }
      page.previewEntry()
      check(1, 0)
      page.back()
      page.back()
      if (key === 'battle' || key === 'river') {
        page.openEntry(tap({ type: 'KONG', seat: 3 }))
        check(1, 0)
        page.back()
      }
    } else if (game === 'POKER' || game === 'GENERIC') {
      directEntry(page, room, check)
    } else if (page.data.table.cards) {
      page.openEntry(tap({ type: 'PAIR', seat: 2 }))
      const controls = check(1, 0)
      assert.ok(controls.some(n => n.attr.bindtap === 'previewEntry'))
      assert.ok(!controls.some(n => n.attr.bindtap === 'submitEntry'))
      assert.ok(!controls.some(n => n.attr['data-field'] === 'from'))
      page.back()
      page.openEntry(tap({ type: 'VECTOR' }))
      check(1, 0)
      page.back()
    }
    check(1)
    page.log()
    check(1, 0)
    page.receipt(tap({ seq: 1 }))
    check(1, 0)
    for (const state of ['REVIEW', 'FINISHED']) {
      for (const mySeat of [1, 2]) {
        page.accept({ ...room, mySeat, state, closedAt: Date.now() }, true)
        check(state === 'FINISHED' ? 1 : 0)
      }
    }
    page.log()
    check(1, 0)
    page.back()
    check(1)
    page.adClose()
    check()
    if (variants.isOnlineCardGame(game)) {
      page.accept({ ...room, local: true, state: 'ARCHIVED' }, true)
      const archived = check()
      assert.ok(archived.some(n => n.attr.bindtap === 'again' && n.children.join('').includes('联机')))
      assert.ok(!archived.some(n => n.attr.bindtap === 'action' || n.attr.bindtap === 'openEntry'))
    }
  }
  // 通用本机牌桌和联机房间共用记分模板，关闭后切换前后台也不再请求。
  page.setData({ room: null, screen: 'setup' })
  page.updateSetup(variants.setup('GENERIC', 'manual', false), false)
  check()
  page.create()
  page.setData({ adAllowed: true })
  check(1)
  page.onHide()
  check(1, 0)
  page.onShow()
  check(1)
  page.adClose()
  page.onHide()
  page.onShow()
  check()
  page.send({ type: 'CANCEL' })
  check()
}
