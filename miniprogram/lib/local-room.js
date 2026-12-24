const { title, isOnlineCardGame, supportsLocalRoom } = require('./variants')
const prefix = 'zmp.v3.local.'
const perRoomLimit = 200
const historyLimit = 50

function read(key) {
  try { return wx.getStorageSync(prefix + key) || null } catch (e) { return null }
}

function write(key, value) {
  try { wx.setStorageSync(prefix + key, value) } catch (e) {
    throw new Error('本机存储不足，本次更改未保存')
  }
}
function history() { return read('history') || [] }
function draftAt(key) {
  const draft = read(key)
  return draft && !history().some(item => item.roomId === draft.roomId) ? draft : null
}
function current() {
  const draft = draftAt('active')
  return draft && supportsLocalRoom(draft.game) ? draft : null
}

// 旧版未结束的牌桌只供回看，不作为已完赛战报，也不占用通用记分的续局入口。
function archived() {
  const active = draftAt('active')
  const draft = active && isOnlineCardGame(active.game) ? active : draftAt('archive')
  return draft && isOnlineCardGame(draft.game) ? { ...draft, state: 'ARCHIVED', local: true } : null
}
function report(id) {
  if (history().some(m => m.roomId === id)) return read('report.' + id)
  const old = archived()
  return old && old.roomId === id ? old : null
}

function remove(id) {
  const old = archived()
  if (old && old.roomId === id) {
    write('archive', '')
    if ((read('active') || {}).roomId === id) write('active', '')
    return
  }
  write('history', history().filter(item => item.roomId !== id))
  write('report.' + id, '')
}

function save(room) {
  if (room.state !== 'FINISHED') {
    write('active', room)
    return room
  }
  const all = history().filter(item => item.roomId !== room.roomId)
  all.unshift({
    roomId: room.roomId, title: title(room), closedAt: room.closedAt,
    text: room.seats.map(s => s.nickname + ' ' + s.score).join(' · ')
  })
  write('report.' + room.roomId, room)
  write('history', all.slice(0, historyLimit))
  write('active', '')
  all.slice(historyLimit).forEach(item => write('report.' + item.roomId, ''))
  return room
}

function create(config, names) {
  if (!supportsLocalRoom(config.game)) throw new Error('该玩法仅支持联机记分')
  const old = draftAt('active')
  if (old) {
    if (!isOnlineCardGame(old.game)) throw new Error('请先结束未完成的本机对局')
    write('archive', old)
  }
  const now = Date.now()
  return save({
    ...config, roomId: 'local-' + now, state: 'PLAYING', handNo: 1, handCount: 0,
    hostSeat: 1, mySeat: 1, local: true, hasScore: false, hasCurrent: false,
    seq: 1, revision: 1, epoch: 1, events: [], createdAt: now,
    seats: Array.from({ length: config.capacity }, (_, index) => ({
      seat: index + 1, nickname: names[index] || '玩家 ' + (index + 1), score: 0, confirmed: false, proxy: false
    }))
  })
}

function command(previous, input) {
  if (!supportsLocalRoom(previous.game)) throw new Error('旧版本机对局仅供查看')
  const room = current()
  if (!room || previous.roomId !== room.roomId || previous.seq !== room.seq) throw new Error('牌桌已更新，请重新进入')
  const type = input.type
  if (room.state === 'REVIEW') {
    if (type === 'FINISH') return save({ ...room, state: 'FINISHED', closedAt: Date.now(), seq: room.seq + 1 })
    if (type !== 'RESUME') throw new Error('先回桌修改')
  }
  room.seq++
  room.revision++
  if (type === 'CANCEL' && !room.hasScore) {
    write('active', '')
    return null
  }
  if (type === 'REVIEW' && room.hasScore) return save({ ...room, state: 'REVIEW' })
  if (type === 'RESUME') return save({ ...room, state: 'PLAYING' })
  if (type === 'NEXT') {
    if (!room.hasCurrent) throw new Error('本局还没有有效分数')
    room.handNo++
    room.epoch++
    room.hasCurrent = false
    return save(room)
  }

  let detail
  let summary
  if (type === 'REVERSE') {
    const latest = room.events.find(item => item.type !== 'REVERSE' && !item.reversed && item.handNo === room.handNo)
    if (!latest || latest.seq !== input.targetSeq) throw new Error('本局已经没有可撤回的记分')
    latest.reversed = true
    detail = { deltas: latest.detail.deltas.map(n => -n) }
    summary = '撤回第 ' + latest.seq + ' 笔'
    room.epoch++
  } else if (type === 'VECTOR') {
    const d = input.changes
    if (!Array.isArray(d) || d.length !== room.capacity || d.some(n => !Number.isInteger(n) || Math.abs(n) > 9999) ||
      d.every(n => !n) || d.reduce((a, b) => a + b, 0)) throw new Error('各家变化应为整数且合计为零')
    detail = { deltas: d }
    summary = '本机记分'
  } else if (type === 'PAIR') {
    const d = room.seats.map(() => 0)
    const { seat, from, points } = input
    if (![seat, from].every(n => Number.isInteger(n) && n >= 1 && n <= room.capacity) ||
        seat === from || !Number.isInteger(points) || points < 1 || points > 9999) throw new Error('请核对双方及分数')
    d[seat - 1] = points
    d[from - 1] = -points
    detail = { deltas: d, seat, from }
    summary = from + ' 号 → ' + seat + ' 号 ' + points + ' 分'
  } else throw new Error('这一步当前不可用')

  room.events.unshift({ seq: room.seq, handNo: room.handNo, actor: 1, type, summary, detail, createdAt: Date.now() })
  if (room.events.length > perRoomLimit) {
    const index = room.events.map(e => e.handNo !== room.handNo || e.reversed || e.type === 'REVERSE').lastIndexOf(true)
    if (index === -1) throw new Error('单局明细已满，请先开下一局')
    room.events.splice(index, 1)
  }
  room.seats = room.seats.map((s, i) => ({ ...s, score: s.score + detail.deltas[i] }))
  room.hasCurrent = room.events.some(e => e.handNo === room.handNo && !e.reversed && e.type !== 'REVERSE')
  room.hasScore = room.handNo > 1 || room.hasCurrent
  room.handCount = room.handNo - (room.hasCurrent ? 0 : 1)
  return save(room)
}
module.exports = { current, archived, create, command, history, report, remove }
