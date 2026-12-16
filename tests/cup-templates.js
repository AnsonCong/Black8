const { tap } = require('./helpers')
const assert = require('node:assert/strict')
const { now, example, draw, finish, room, cupRecord } = require('./cup-fixtures')
const stats = require('../miniprogram/lib/insights')
const tournaments = require('../miniprogram/lib/tournament')
const cups = require('../miniprogram/lib/cup-store')
const placements = require('../miniprogram/lib/ads')
function testAd(slot) {
  const data = placements.data(slot)
  return { ...data, adUnit: data.adUnit || 'adunit-' + '0'.repeat(16) }
}
module.exports = function (page, route, check) {
  const isHistory = route === 'page/history/index'
  const ads = isHistory ? 1 : 0
  const gate = check(ads)
  if (route === 'page/events/index' || route === 'page/tournament/index') {
    assert.ok(gate.some(b => b.attr.bindtap === 'signInCup'))
    assert.ok(!gate.some(b => ['create', 'scan', 'poster', 'enroll'].includes(b.attr.bindtap)))
    page.setData({ cupAccess: 'checking' })
    assert.ok(!check().some(b => b.attr.bindtap === 'signInCup'))
    page.setData({ cupAccess: 'open' })
  }
  if (route === 'page/events/index') {
    const item = tournaments.summary(example(), now)
    const hall = Array.from({ length: 4 }, (_, i) => ({ ...item, id: String(i) }))
    page.setData({ ...testAd('cupHall'), hall, error: '', next: null, pendingCount: 0 })
    check(1)
    page.setData({ panel: 'city' })
    check(1, 0)
    page.setData({ panel: '', pendingCount: 1 })
    check()
    page.setData({ pendingCount: 0, next: item })
    check()
    page.setData({ next: null, hall: hall.slice(1) })
    check()
    page.setData({ section: 'mine', hall, mine: hall })
    check()
    page.setData({ section: 'hall', ...placements.data() })
    page.setData({ hall: [item], mine: [item], signedIn: true, next: item, queue: [item], pendingCount: 1 })
    check()
    for (const panel of ['new', 'number', 'city', '']) {
      page.setData({ panel })
      check()
    }
    for (const mineTab of [0, 1, 2]) {
      page.setData({ section: 'mine', mineTab, drafts: [item] })
      check()
    }
    return
  }
  if (route === 'page/tournament/index') {
    const final = finish()
    for (const me of [0, 1]) {
      page.present({ ...final, owner: false, me })
      page.setData(testAd('cupReview'))
      check(1)
      page.setData({ panel: 'poster', posterPath: 'wxfile://demo.png', videoReady: true, posterKind: 'preview' })
      const offer = check(1, 0)
      assert.ok(offer.some(b => b.attr.bindtap === 'unlockPoster'))
      assert.ok(!offer.some(b => b.attr.bindtap === 'viewPoster'))
      page.setData({ posterKind: 'gold', honorUntil: now, videoReady: false })
      const unlocked = check(1, 0)
      assert.ok(!unlocked.some(b => b.attr.bindtap === 'unlockPoster'))
      assert.ok(unlocked.some(b => b.attr.bindtap === 'viewPoster'))
      page.close()
      page.setData({ tab: 'tree' })
      check()
      page.setData({ tab: 'overview', ...placements.data() })
    }
    page.present(final)
    page.setData(testAd('cupReview'))
    check()
    page.setData({ ...placements.data(), c: null, info: null })
    page._cup = null
    page.editor('quick')
    check()
    page.setData({ names: '甲 乙 丙 丁 戊' })
    page.previewEvent()
    check()
    page.back()
    page.editor('club')
    page.setData({ extra: true, 'form.published': true, 'form.game': 'SNOOKER' })
    check()
    page.setData({ view: 'preview', info: tournaments.summary(example(), now) })
    check()
    page.present(example(), { tab: 'overview' })
    check()
    page.setData({ tab: 'players' })
    check()
    for (const panel of ['add', 'line', 'join', 'person', 'contact', 'phone', 'ask', 'poster', 'code']) {
      page.setData({ panel, person: example().players[0], qr: cups.localCode(example().scene), posterPath: 'wxfile://fixture.png' })
      check()
    }
    // Legacy payloads must never be bound to a text, button, aria or data attribute.
    const originalNight = page.data.night
    for (const night of [false, true]) {
      for (const [contactLabel, maskedPhone] of [['联系主办方', '021****1234'], ['联系选手 · 青竹', '139****8901']]) {
        page.setData({ panel: 'phone', night, contactLabel, phone: '13912348901', dialTicket: 'private-dial-ticket',
          checking: true, maskedPhone: '' })
        check()
        page.setData({ checking: false, maskedPhone })
        check()
        page.setData({ checking: true })
        check()
      }
    }
    page.close()
    page.setData({ night: originalNight, phone: '', dialTicket: '' })
    for (const c of [draw(4), draw(13), draw(32), finish(), { ...draw(), owner: false, me: 1 }]) {
      page.present(c)
      for (const tab of page.data.tabs) {
        page.chooseTab(tap({ tab: tab.key }))
        check()
      }
      page.setData({ tab: 'games' })
      for (const round of page.data.c.rounds) {
        page.chooseRound(tap({ round: round.round }))
        check()
      }
      page.chooseRound(tap({ round: 1 }))
      if (c.phase === 'LIVE' && c.owner) {
        page.arrange(tap({}))
        assert.equal(page.data.view, 'plan')
        check()
      }
      page.present(c, { tab: 'games' })
      page.selectMatch(tap({ no: 1 }))
      check()
      page.setData({ panel: 'link', candidates: [{ id: '1', text: '测试', selected: true }] })
      check()
      page.close()
    }
    return
  }
  const rows = [room(0), cupRecord(), room(1, 'NINE'), room(2, 'SNOOKER', 74, 23, { best: 70 }),
    room(3, 'MAHJONG', 90, -90, { variant: 'battle', options: { base: 1, cap: 3 }, mahjong: { wins: 1, draws: 1, paid: 0, bestFan: 4 } }),
    room(4, 'POKER'), room(5, 'GENERIC')]
  page.setData({ signedIn: true, hasRecords: true })
  page._rows = rows
  page._now = now
  page.redraw()
  check(ads)
  if (isHistory) {
    page.expand(tap({ id: 'cup1' }))
    check(1)
    page.filterTab(tap({ field: 'category', key: 'pool' }))
    for (const scope of stats.scenes) {
      page.filterTab(tap({ field: 'scope', key: scope.key }))
      check(1)
    }
    page.adClose()
    check()
    return
  }
  for (const category of stats.categories) {
    page.select(tap({ field: 'category', key: category.key }))
    check()
    page.select(tap({ field: 'metric', key: 1 }))
    check()
    page.drill(tap({ key: 'last' }))
    check()
    page.back()
  }
  page.method()
  check()
}
