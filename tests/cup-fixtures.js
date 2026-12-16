const rules = require('../miniprogram/lib/tournament')
const now = Date.UTC(2026, 11, 14, 12, 0)
function example(count = 5) {
  const players = Array.from({ length: count }, (_, i) => ({ no: i + 1, name: '球友' + (i + 1),
    state: 'IN', checked: i !== 1, reply: 'PENDING', contact: i === 0, proxy: i === count - 1 }))
  return { ...rules.initial(false, now), id: 'a'.repeat(36), phase: 'OPEN', local: false, owner: true,
    scene: 'T' + 'a'.repeat(22), code: '012345', published: true, title: '联赛', city: '上海',
    venue: '光明球房', address: '一号楼', gold: '球杆', silver: '奖牌', rules: '限时平分加赛', canJoin: true,
    me: 2, now, cap: 16, createdAt: now, confirmUntil: now + 3600000, revision: 1, queue: 0,
    checkIn: '2026-12-15T13:00', count, players, games: [], changes: [] }
}
function draw(count = 5) {
  const c = example(count)
  return rules.advance(c, { type: 'DRAW', order: c.players.map(p => p.no) }, now)
}
function finish(cup = draw(5)) {
  for (const g of cup.games.filter(g => !g.bye)) {
    cup = rules.advance(cup, { type: 'SCORE', no: g.no, x: g.target, y: 1 }, now + g.no * 60000)
  }
  return cup
}
function room(index, game = 'EIGHT', score = 3, other = 2, options = {}) {
  return { id: 'room-' + index, kind: 'ROOM', game, closedAt: now - index * 86400000, variant: 'manual', me: 2, options: {},
    players: [{ no: 1, name: '甲', score: other, peer: 'a' }, { no: 2, name: '乙', score }], ...options }
}
function cupRecord() {
  return { id: 'cup1', game: 'EIGHT', title: '八球赛', kind: 'CUP', closedAt: now - 3000, place: 1, count: 5, me: 1, rounds: 3,
    path: [{ no: -1, round: 1, result: 'BYE', won: true, at: 0 },
      { no: 2, round: 2, result: 'FORFEIT', won: true, at: now - 10000, opponent: { no: 2, name: '代号' } },
      { no: 4, round: 3, result: 'SCORE', won: true, score: 5, other: 2, at: now - 3000,
        opponent: { no: 4, name: '同名', peer: 'a' } }] }
}
function signedIn(t) {
  const api = require('../miniprogram/lib/online')
  const user = { accountScope: 'cup-tester', nickname: '测试球友' }
  t.mock.method(api, 'ready', () => true)
  t.mock.method(api, 'identity', () => user)
  t.mock.method(api, 'activeIdentity', () => user)
  return api
}
module.exports = { now, example, draw, finish, room, cupRecord, signedIn }
