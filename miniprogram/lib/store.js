const game = require('./game')

const PREFIX = 'black8.v1.'
const HISTORY_LIMIT = 80
const memory = Object.create(null)
const pending = new Set()
let warned = false

function warn() {
  if (warned) return
  warned = true
  wx.showToast({ title: '本机存储不可用，数据可能仅本次有效', icon: 'none', duration: 3000 })
}

function read(key) {
  if (Object.prototype.hasOwnProperty.call(memory, key)) return memory[key]
  try {
    memory[key] = wx.getStorageSync(PREFIX + key) || null
  } catch (err) {
    warn()
  }
  return memory[key]
}

function write(key, value) {
  memory[key] = value
  try {
    wx.setStorageSync(PREFIX + key, value)
    pending.delete(key)
    return true
  } catch (err) {
    pending.add(key)
    warn()
    return false
  }
}

function flush() {
  Array.from(pending).forEach(key => write(key, memory[key]))
}

function current(mode) {
  const stored = read(mode)
  if (!game.valid(stored, mode)) return game.create(mode)
  // 如果写完战绩、清空对局之前进程中断，下一次启动不能再次结算同一场。
  if (stored.started !== null && history().some(item => item.id === mode + '-' + stored.started)) {
    const next = game.create(mode, stored.config)
    write(mode, next)
    return next
  }
  return stored
}

function history() {
  const rows = read('history')
  return Array.isArray(rows) ? rows.filter(game.validRecord) : []
}

function finish(match, now) {
  if (!match.count || match.started === null) return null
  const result = game.record(match, now)
  // 先写战绩。空间不足时停留在结算页，保留现有对局供重试。
  const existing = history()
  const records = existing.filter(row => row.id !== result.id)
  if (!write('history', [result].concat(records).slice(0, HISTORY_LIMIT))) {
    memory.history = existing
    pending.delete('history')
    return null
  }
  write(match.mode, game.create(match.mode, match.config))
  return result
}

function preferences() {
  return { haptics: true, awake: false, ...read('preferences') }
}

module.exports = { HISTORY_LIMIT, read, write, flush, current, history, finish, preferences }
