const { test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const { launch, mockDevice, restart } = require('./helpers')
const routes = require('../miniprogram/app.json').pages

const menu = { from: 'menu' }
const button = kind => ({ from: 'button', target: { dataset: { kind } } })
const pages = []
function open(name, query = {}) {
  const page = launch('page/' + name + '/index', query)
  pages.push(page)
  return page
}
beforeEach(() => { restart(); mockDevice() })
afterEach(() => pages.splice(0).forEach(p => p.onUnload?.()))

test('每个公开页面转发均使用桌麻牌新封面和有效路径，朋友圈使用方图且不附带原始参数', () => {
  for (const route of routes) {
    const name = route.split('/')[1]
    const page = open(name, { id: 'private-id', scene: 'Z'.repeat(22) })
    if (name === 'privacy') {
      assert.equal(page.onShareAppMessage, undefined)
      continue
    }
    const card = page.onShareAppMessage(menu)
    const game = ['chinese8ball', 'chase9ball', 'snooker', 'ballDivide'].includes(name)
    assert.equal(card.path, game ? '/' + route : '/page/home/index')
    assert.equal(card.imageUrl, '/assets/share-zmp.jpg')
    assert.match(card.title, /桌麻牌记分工具/)
    assert.doesNotMatch(JSON.stringify(card), /black8|台球记分助手|抽个签|private-id|ZZZZZ|roomId/i)
    if (page.onShareTimeline) {
      const moment = page.onShareTimeline()
      assert.equal(moment.query, '')
      assert.equal(moment.imageUrl, '/assets/share-zmp-square.jpg')
      assert.equal(moment.title, card.title)
    }
  }
})

test('右上角不分享战报，只有主动点击分享战报才传海报和比分，生成失败时依然有封面', () => {
  const game = require('../miniprogram/lib/game')
  const store = require('../miniprogram/lib/store')
  const start = game.create('eight', { names: ['竹影', '松风'] })
  const record = store.finish(game.play(start, { type: 'rack', n: 1, p: 1 }, 1000), 2000)
  const page = open('result', { id: record.id })
  const event = button('report')
  assert.equal(page.onShareAppMessage(event).imageUrl, '/assets/share-zmp.jpg')
  page.setData({ posterPath: 'wxfile://score.png' })
  const share = page.onShareAppMessage(event)
  assert.match(share.title, /中式八球战报 0 : 1 · 松风 获胜/)
  assert.equal(share.imageUrl, 'wxfile://score.png')
  assert.equal(share.path, '/page/chinese8ball/index')
  for (const input of [menu, button('invite'), undefined, { from: 'button' }]) {
    const safe = page.onShareAppMessage(input)
    assert.doesNotMatch(JSON.stringify(safe), /松风|竹影|0 : 1|wxfile|战报/)
    assert.equal(safe.imageUrl, '/assets/share-zmp.jpg')
    assert.ok(!JSON.stringify(safe).includes(record.id))
  }
  const labels = []
  const context = new Proxy({
    createLinearGradient() { return { addColorStop() {} } },
    fillText(value) { labels.push(value) }
  }, { get: (obj, key) => obj[key] || (() => {}) })
  require('../miniprogram/lib/poster').paint(context, page.data.info, page.data.players)
  assert.ok(labels.includes('桌麻牌记分工具'))
  assert.ok(labels.includes('松风'))
  assert.doesNotMatch(labels.join(''), /black8/i)
})

test('专用邀请只发有效入座链接，所有玩法都不转发真实席位、头像与房间号', () => {
  const variants = require('../miniprogram/lib/variants')
  const token = 'abcdefghi0123456789xyz'
  const page = open('room', { online: '1' })
  for (const game of Object.keys(variants.labels)) {
    const room = { ...variants.setup(game, 'manual', true), state: 'WAITING', hostSeat: 1, mySeat: 1,
      seats: [{ seat: 1, nickname: '昵称不可见', score: 88 }], roomId: 'hidden-room-id',
      invite: { code: '994488', scene: token, expiresAt: Date.now() + 30000 } }
    const table = { host: true, inviteValid: true, name: variants.title(room) }
    page.setData({ screen: 'lobby', room, table, balls: [3, 8, 9], revealing: true })
    const invitation = page.onShareAppMessage(button('invite'))
    assert.equal(invitation.path, '/page/room/index?scene=' + token)
    assert.ok(invitation.title.includes(table.name))
    if (game === 'MAHJONG') assert.match(invitation.title, /麻将自定义记分/)
    if (game === 'GENERIC') assert.match(invitation.title, /通用记分/)
    if (game === 'POKER') assert.match(invitation.title, /扑克记分/)
    assert.equal(invitation.imageUrl, '/assets/share-zmp-invite.jpg')
    assert.doesNotMatch(JSON.stringify(invitation), /994488|昵称不可见|hidden-room-id/)
    assert.deepEqual(page.data.balls, [])
    assert.equal(page.onShareAppMessage(menu).path, '/page/home/index')
    for (const change of [
      { 'room.invite.expiresAt': 1 }, { 'room.invite.scene': token + '&extra=1' },
      { 'table.host': false }, { 'table.inviteValid': false }, { 'room.state': 'PLAYING' }, { screen: 'table' }
    ]) {
      page.setData({ room, table, screen: 'lobby', ...change })
      assert.equal(page.onShareAppMessage(button('invite')).path, '/page/home/index')
    }
  }
})
