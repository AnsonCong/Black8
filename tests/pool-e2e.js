const assert = require('node:assert/strict')
const { tap, chooseAgreements } = require('./helpers')
const { labels } = require('../miniprogram/lib/variants')
const snooker = require('../miniprogram/lib/snooker')

const scores = room => room.seats.map(p => p.score)
const action = (page, type, data = {}) => page.action(tap({ type, ...data }))
const undo = page => action(page, 'POOL_UNDO', { target: page.data.table.last.seq })

module.exports = async function poolRooms(createDevice, until) {
  async function open(game, count, options = {}) {
    const clients = Array.from({ length: count }, (_, i) => createDevice(i ? 'join' : 'setup'))
    const pages = clients.map(c => c.page)
    const [host, ...guests] = pages
    const label = labels[game] + ' ' + count + ' 人'
    const names = pages.map((_, i) => '球友' + (i + 1))
    async function login(page, nickname) {
      await until(() => page.data.accountPanel === 'notice', label + '登录')
      chooseAgreements(page, 'terms', 'privacy')
      await page.allowLogin()
      assert.equal(page.data.accountPanel, 'name')
      await page.submitNickname({ detail: { value: { nickname } } })
    }
    host.changeGame(tap({ game }))
    if (game === 'NINE') host.adjust(tap({ cmd: 'capacity', value: count }))
    for (const [field, value] of Object.entries(options)) host.adjust(tap({ cmd: 'options', field, value }))
    assert.equal(host.data.setup.capacity, count)
    host.create()
    await login(host, names[0])
    await until(() => host.data.screen === 'lobby' && !host.data.busy, label + '创建')
    const { roomId, invite } = host.data.room
    await Promise.all(guests.map(async (page, index) => {
      page.enterCode({ detail: { value: invite.code } })
      page.join()
      await login(page, names[index + 1])
    }))
    await until(() => host.data.room.applications.length === guests.length, label + '申请入座')
    for (const nickname of names.slice(1)) {
      const ticket = host.data.room.applications.find(item => item.nickname === nickname).requestId
      assert.equal(await action(host, 'APPROVE', { ticket }), true)
    }
    await until(() => pages.every(p => p.data.screen === 'lobby' && p.data.room.seats.length === count), label + '入座')
    assert.equal(await action(host, 'START'), true)

    async function synced(seq, screen = 'table') {
      await until(() => pages.every(({ data }) => data.screen === screen && !data.busy &&
        data.room?.seq === seq && (screen === 'report' || data.connection === '已同步')), label + '同步 ' + seq)
      const room = host.data.room
      for (const [i, p] of pages.entries()) {
        assert.equal(p.data.room.roomId, roomId)
        assert.equal(p.data.room.mySeat, i + 1)
        assert.equal(p.data.room.game, game)
        assert.deepEqual(p.data.room.seats.map(s => s.nickname), names)
        assert.deepEqual(scores(p.data.room), scores(room))
        assert.deepEqual(p.data.room.board, room.board)
        assert.equal(p.data.room.handNo, room.handNo)
        assert.equal(p.data.room.revision, room.revision)
        assert.equal(p.data.unresolved, false)
      }
      return room
    }
    async function step(touch, screen) {
      const seq = host.data.room.seq
      await touch()
      return synced(seq + 1, screen)
    }
    async function finish() {
      const expected = scores(host.data.room)
      await step(() => action(host, 'REVIEW'), 'review')
      assert.equal(host.data.table.remaining, count - 1)
      await step(() => action(host, 'FINISH'), 'report')
      for (const [i, client] of clients.entries()) {
        const [report] = await client.api.call('GET', '/history')
        assert.equal(report.roomId, roomId)
        assert.equal(report.mySeat, i + 1)
        assert.equal(report.score, expected[i])
        assert.equal((await client.api.profile()).roomId, undefined)
      }
    }
    await synced(host.data.room.seq)
    assert.ok(clients.every(c => c.notices > 0))
    assert.equal(new Set(clients.map(c => c.api.identity().accountScope)).size, count)
    return { clients, pages, host, synced, step, finish }
  }

  async function eight() {
    const { pages, host, clients, synced, step, finish } = await open('EIGHT', 2,
      { target: 3, first: 2, rule: 'alternate' })
    const guest = pages[1]
    const rack = (p, seat) => p.chooseSeat(tap({ seat }))
    assert.equal(host.data.room.board.breaker, 2)
    const start = host.data.room.seq
    const results = await Promise.all(pages.map(p => rack(p, 1)))
    assert.equal(results.filter(Boolean).length, 1, '同时点同一局只能记一次')
    assert.match(clients[results.indexOf(false)].tips.at(-1), /牌桌已更新/)
    const first = await synced(start + 1)
    assert.deepEqual(scores(first), [1, 0])
    assert.equal(first.board.breaker, 1)
    await step(() => undo(pages[results.indexOf(false)]))
    assert.deepEqual(scores(host.data.room), [0, 0])
    assert.equal(guest.data.room.board.breaker, 2)
    guest.onHide()
    const before = host.data.room.seq
    await rack(host, 2)
    assert.equal(guest.data.room.seq, before)
    guest.onShow()
    await synced(before + 1)
    assert.deepEqual(scores(guest.data.room), [0, 1])
    clients[1].drop = true
    await rack(guest, 1)
    assert.ok(guest.data.unresolved)
    await guest.recover()
    await synced(before + 2)
    assert.deepEqual(scores(host.data.room), [1, 1])
    await step(() => rack(host, 1))
    await step(() => rack(guest, 1))
    assert.ok(pages.every(p => p.data.table.locked))
    assert.equal(host.data.room.handCount, 4)
    await step(() => undo(host))
    assert.ok(pages.every(p => !p.data.table.locked))
    await step(() => rack(guest, 1))
    assert.deepEqual(scores(host.data.room), [3, 1])
    assert.equal(host.data.table.last.displayHand, 4)
    assert.equal(await action(guest, 'REVIEW'), false)
    await finish()
    console.log('PASS 中式八球双端同记只算一局、交叉撤销、切后台、回执丢失重试、抢三和双方战报')
  }

  async function nine(count, linked) {
    const { clients, pages, host, step, finish } = await open('NINE', count, { linked: linked ? 'yes' : 'no' })
    const last = pages.at(-1)
    const changes = (seat, n) => pages.map((_, i) =>
      i + 1 === seat ? n * (linked ? count - 1 : 1) : linked ? -n : 0)
    const select = (p, seat) => p.chooseSeat(tap({ seat }))
    assert.equal(host.data.room.options.linked, linked)
    if (count === 4 && linked) {
      clients.at(-1).disconnect()
      await until(() => last.data.connection === '定时同步', '九球长连接断开后自动切换')
    }
    select(last, 1)
    const scorer = count === 4 && linked ? host : last
    await step(() => scorer.points(tap({ n: 2 })))
    assert.deepEqual(scores(host.data.room), changes(1, 2))
    select(host, count)
    host.setPoints({ detail: { value: '-13' } })
    await step(() => host.points(tap({})))
    assert.deepEqual(scores(last.data.room), changes(1, 2).map((v, i) => v + changes(count, -13)[i]))
    assert.equal(host.data.customPoints, '')
    assert.equal(last.data.selected, 1)
    await step(() => undo(last))
    assert.deepEqual(scores(host.data.room), changes(1, 2))
    if (linked) assert.ok(pages.every(p => p.data.table.total === 0))
    if (count === 8) {
      // Different scores submitted against the same version must not silently overwrite each other.
      const before = scores(host.data.room)
      const writers = [host, last]
      writers.forEach((p, i) => {
        select(p, i + 1)
        p.setPoints({ detail: { value: String(i + 3) } })
      })
      await step(() => Promise.all(writers.map(p => p.points(tap({})))))
      const retry = writers.filter(p => p.data.customPoints !== '')
      assert.equal(retry.length, 1)
      const account = clients.find(c => c.page === retry[0])
      assert.match(account.tips.at(-1), /牌桌已更新/)
      await step(() => retry[0].points(tap({})))
      assert.deepEqual(scores(host.data.room), before.map((v, i) => v + changes(1, 3)[i] + changes(2, 4)[i]))
    }
    await finish()
    console.log('PASS 九球追分', count, '人', linked ? '联动' : '独立', '加减、自定义负分、跨端撤销与个人战绩')
  }

  async function frame(reds) {
    const { pages, host, step, finish } = await open('SNOOKER', 2, { reds })
    let board = snooker.initial(reds)
    const shots = []
    // The standalone scorer numbers players from zero. Alternate devices for every shot.
    async function play(type, n = 0) {
      const device = pages[shots.length % 2]
      if (type === 'undo') {
        board = shots.pop().before
        await step(() => undo(device))
      } else {
        const value = type === 'start' ? n + 1 : n
        const shot = { type, n }
        const before = board
        board = snooker.next(board, shot, { reds }, shots.at(-1))
        assert.ok(board, '无效测试杆 ' + type + ' ' + n)
        shots.push({ before, action: shot })
        await step(() => device.strike(tap({ action: type, value })))
      }
      const { room, table } = host.data
      assert.deepEqual(scores(room), board.scores)
      assert.equal(room.board.turn, board.turn + 1)
      for (const key of ['on', 'reds', 'run', 'best', 'respot']) assert.deepEqual(room.board[key], board[key])
      assert.equal(table.tableValue, snooker.tablePoints(board))
      assert.equal(table.locked, board.on === 8)
    }
    await play('start', 0)
    if (reds === 6) {
      await play('pot', 1)
      await play('extraRed')
      await play('foul', 5)
      await play('replay')
      await play('undo')
      await play('free')
      await play('pot', 7)
      await play('switch')
      await play('reds', -1)
      await play('undo')
    }
    while (board.reds) {
      await play('pot', 1)
      await play('pot', 7)
    }
    for (let colour = 2; colour <= 7; colour++) await play('pot', colour)
    await play('undo')
    await play('pot', 7)
    if (reds !== 6) assert.deepEqual(board.best, [reds * 8 + 27, 0])
    await finish()
    console.log('PASS 斯诺克', reds, '红，两端逐杆对照单机比分、球序、单杆、台面与撤销', board.scores)
  }

  async function draw() {
    const { clients, pages, host, synced, step } = await open('DRAW', 3)
    const [, guest, third] = pages
    const id = host.data.room.roomId
    assert.equal(host.data.room.handNo, 0)
    assert.equal(await action(guest, 'DEAL'), false)
    assert.equal(await action(host, 'DEAL'), true)
    await synced(host.data.room.seq)
    assert.equal(host.data.room.handNo, 1)
    const earlyRelease = guest.showBalls()
    guest.hideBalls()
    await earlyRelease
    assert.deepEqual(guest.data.balls, [])
    const first = host.data.room.seq
    await Promise.all(pages.map(p => p.showBalls()))
    await synced(first + 3)
    const hands = pages.map(p => p.data.balls)
    assert.ok(hands.every(h => h.length === 5))
    assert.deepEqual(hands.flat().sort((a, b) => a - b), Array.from({ length: 15 }, (_, i) => i + 1))
    for (const p of pages) {
      assert.equal(p.data.table.drawn.length, 3)
      assert.deepEqual(Object.keys(p.data.room.board), ['seen'])
      assert.equal(p.data.room.events, undefined)
      p.hideBalls()
      assert.deepEqual(p.data.balls, [])
    }
    await third.showBalls()
    assert.deepEqual(third.data.balls, hands[2])
    third.onHide()
    assert.deepEqual(third.data.balls, [])
    const previous = clients[2].notices
    third.onShow()
    await until(() => clients[2].notices > previous, '分球回前台重新同步')
    await synced(first + 3)
    // Hold the real first-round response until the next deal is visible on all three devices.
    let release
    clients[1].beforeHand = () => new Promise(resolve => { release = resolve })
    const showing = guest.showBalls()
    await until(() => release, '收到旧轮球号')
    await third.showBalls()
    assert.equal(third.data.balls.length, 5)
    await step(() => action(host, 'DEAL'))
    release()
    delete clients[1].beforeHand
    await showing
    assert.equal(host.data.room.handNo, 2)
    for (const p of pages) {
      assert.deepEqual(p.data.balls, [])
      assert.equal(p.data.table.drawn.length, 0)
    }
    await third.showBalls()
    await synced(first + 5)
    assert.equal(third.data.balls.length, 5)
    action(guest, 'END_DRAW')
    await until(() => !guest.data.busy, '非房主不能结束分球')
    assert.match(clients[1].tips.at(-1), /没有此权限/)
    assert.equal(guest.data.screen, 'table')
    action(host, 'END_DRAW')
    await until(() => pages.every(p => p.data.screen === 'closed'), '分球结束')
    for (const client of clients) {
      assert.deepEqual(client.page.data.balls, [])
      assert.equal((await client.api.profile()).roomId, undefined)
      assert.ok(!(await client.api.call('GET', '/history')).some(r => r.roomId === id))
    }
    console.log('PASS 三人分球仅房主分球，三端各 5 颗互不重复，松手、切后台、重分及结束均隐藏，不留战报')
  }

  await eight()
  await draw()
  for (let count = 2; count <= 8; count++) {
    await nine(count, false)
    await nine(count, true)
  }
  for (const reds of [6, 10, 15]) await frame(reds)
}
