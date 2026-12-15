const test = require('node:test')
const assert = require('node:assert/strict')
const { mockDevice, launch, restart } = require('./helpers')
const { setup } = require('../miniprogram/lib/variants')

const flush = () => new Promise(resolve => setImmediate(resolve))
const photo = 'data:image/jpeg;base64,/9j/QUJDRA=='
const version = 'a'.repeat(36)

function clock(t) {
  const ticks = new Set()
  let now = 100000
  t.mock.method(Date, 'now', () => now)
  t.mock.method(global, 'setInterval', fn => { ticks.add(fn); return fn })
  t.mock.method(global, 'clearInterval', token => ticks.delete(token))
  return async ms => { now += ms; for (const task of [...ticks]) task(); await flush() }
}

function fixture(t, seat = 2, game = 'EIGHT', tick = clock(t)) {
  restart()
  mockDevice()
  const api = require('../miniprogram/lib/online')
  const names = ['青竹', '小满', '阿橙', '北风']
  const user = { accountScope: 'player' + seat, nickname: names[seat - 1] }
  api.identity = () => user
  api.login = async () => user
  const page = launch('page/room/index', { online: '1', game })
  t.after(() => { page.onUnload(); restart() })
  const config = setup(game, 'manual', true)
  const room = { ...config, roomId: 'fixture', seq: 3, revision: 3,
    hostSeat: 1, mySeat: seat, handNo: 1, handCount: 0, events: [], state: 'PLAYING',
    seats: names.slice(0, config.capacity).map((nickname, i) => ({ seat: i + 1, nickname, score: 0 })) }
  const sockets = []
  const requests = []
  const state = { page, room, requests, sockets, tick, offline: false, hold: false }
  api.call = async (method, path, data, key, scope) => {
    assert.equal(scope, user.accountScope)
    requests.push(method + ' ' + path)
    if (path.endsWith('/presence')) return { canClaim: false }
    if (path.endsWith('/ws-tickets')) return { ticket: 'dev-' + sockets.length }
    if (path.endsWith('/seats/1/avatar?version=' + version)) return { avatar: photo }
    assert.match(path, /^\/rooms\/fixture(?:\?afterRevision=\d+)?$/)
    const snapshot = path.endsWith('afterRevision=' + room.revision)
      ? { roomId: room.roomId, revision: room.revision, unchanged: true } : structuredClone(room)
    if (state.hold) await new Promise(resolve => { state.release = resolve })
    return snapshot
  }
  api.socket = async () => {
    if (state.offline) throw new Error('服务暂不支持长连接')
    const socket = {
      readyState: 1, sent: [], closed: false,
      send(o) { this.sent.push(o.data) },
      onOpen(fn) { this.open = fn },
      onClose(fn) { this.end = fn },
      onError(fn) { this.fail = fn },
      onMessage(fn) { this.message = data => fn({ data: JSON.stringify(data) }) },
      close() { this.closed = true; this.end?.() }
    }
    sockets.push(socket)
    return socket
  }
  return state
}

test('长连接不可用时定时追分，恢复后只认证一次，头像按版本取图且后台清除', async t => {
  const f = fixture(t)
  const { page, room, sockets, requests } = f
  f.offline = true
  page.watch(room.roomId)
  await flush()
  assert.equal(page.data.connection, '定时同步')
  assert.equal(page.data.room.revision, 3)
  room.revision++
  room.avatarVersions = { 1: version }
  f.offline = false
  await f.tick(2000)
  assert.equal(page.data.room.revision, 4)
  assert.deepEqual(page.data.seatAvatars, { 1: photo })
  const ws = sockets[0]
  ws.open()
  assert.deepEqual(ws.sent, [JSON.stringify({ ticket: 'dev-0' })])
  ws.message({ revision: 4 })
  assert.equal(page.data.connection, '已同步')
  room.revision++
  room.seats[0].nickname = '青松'
  ws.message({ revision: 5 })
  await flush()
  assert.equal(page.data.table.players[0].nickname, '青松')
  assert.equal(requests.filter(x => x.includes('/avatar?')).length, 1)
  page.onHide()
  assert.equal(ws.closed, true)
  assert.deepEqual(page.data.seatAvatars, {})
  const count = requests.length
  ws.message({ revision: 6 })
  await f.tick(40000)
  assert.equal(requests.length, count)
  page.onShow()
  await flush()
  assert.deepEqual(page.data.seatAvatars, { 1: photo })
  delete room.avatarVersions
  room.revision++
  room.state = 'FINISHED'
  sockets[1].end()
  await flush()
  assert.equal(page.data.screen, 'report')
  assert.deepEqual(page.data.seatAvatars, {})
  assert.equal(JSON.stringify(page.data).includes(photo), false)
})

test('通知早于旧快照到达时，补齐最新版本才显示已同步，忽略无效通知', async t => {
  const f = fixture(t)
  const { page, room, sockets } = f
  f.hold = true
  page.watch(room.roomId)
  await flush()
  const ws = sockets[0]
  room.revision = 5
  room.seats[0].nickname = '阿橙'
  ws.message({ revision: 4 })
  ws.message({ revision: 5 })
  f.release()
  await flush()
  assert.notEqual(page.data.connection, '已同步')
  f.hold = false
  f.release()
  await flush()
  assert.equal(page.data.connection, '已同步')
  assert.equal(page.data.room.revision, 5)
  assert.equal(page.data.table.players[0].nickname, '阿橙')
  assert.equal(f.requests.filter(r => r.startsWith('GET ')).length, 2)
  for (const invalid of [null, {}, { revision: '6' }, { revision: 4 }]) ws.message(invalid)
  await flush()
  assert.equal(page.data.room.revision, 5)
  assert.equal(f.requests.filter(r => r.startsWith('GET ')).length, 2)
})

test('收到新版本通知但读取仍是旧分数，不等下一次长连接心跳就补齐', async t => {
  const f = fixture(t)
  const { page, room, sockets } = f
  page.watch(room.roomId)
  await flush()
  sockets[0].message({ revision: 3 })
  assert.equal(page.data.connection, '已同步')
  sockets[0].message({ revision: 4 })
  await flush()
  assert.equal(page.data.connection, '同步中')
  assert.equal(page.data.table.players[1].score, 0)
  room.revision = 4
  room.seq = 4
  room.handCount = 1
  room.seats[1].score = 1
  room.events = [{ seq: 4, type: 'RACK', handNo: 1, actor: 2, summary: '2 号赢一局', detail: { deltas: [0, 1] } }]
  await f.tick(2000)
  assert.equal(page.data.connection, '已同步')
  assert.equal(page.data.table.players[1].score, 1)
  assert.equal(page.data.table.recent.sub, '第 1 局 · 2 号记录')
})

test('四份独立扑克页面在慢请求、后台和乱序通知下收敛到同一比分，保留各自座位', async t => {
  const tick = clock(t)
  const clients = [1, 2, 3, 4].map(n => fixture(t, n, 'POKER', tick))
  for (const { page, room } of clients) {
    room.avatarVersions = { 1: version }
    page.watch(room.roomId)
  }
  await flush()
  for (const { page, sockets } of clients) {
    sockets[0].message({ revision: 3 })
    assert.deepEqual(page.data.seatAvatars, { 1: photo })
  }
  const slow = clients[1]
  const hidden = clients[3]
  hidden.page.onHide()
  slow.hold = true
  function notify(revision, scores) {
    for (const { room, sockets } of clients) {
      room.revision = revision
      room.seq = revision
      room.handCount = 1
      room.seats.forEach((player, i) => { player.score = scores[i] })
      sockets[0].message({ revision })
    }
  }
  notify(4, [-5, 0, 5, 0])
  await flush()
  const final = [-5, -8, 5, 8]
  notify(5, final)
  await flush()
  assert.equal(slow.page.data.connection, '同步中')
  assert.equal(hidden.page.data.room.revision, 3)
  assert.deepEqual(hidden.page.data.seatAvatars, {})
  slow.hold = false
  slow.release()
  hidden.page.onShow()
  await flush()
  hidden.sockets[1].message({ revision: 5 })
  for (const [i, { page, sockets }] of clients.entries()) {
    sockets.at(-1).message({ revision: 4 })
    assert.equal(page.data.connection, '已同步')
    assert.equal(page.data.room.revision, 5)
    assert.equal(page.data.table.total, 0)
    assert.deepEqual(page.data.table.players.map(p => p.score), final)
    assert.equal(page.data.table.players.find(p => p.me).seat, i + 1)
    assert.equal(page.data.table.players[i].location, 'south')
    assert.deepEqual(page.data.seatAvatars, { 1: photo })
  }
})
