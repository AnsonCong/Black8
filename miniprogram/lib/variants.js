const { meta } = require('./mahjong-data')

const labels = {
  MAHJONG: '麻将', POKER: '扑克', GENERIC: '通用', EIGHT: '中式八球',
  NINE: '九球追分', SNOOKER: '斯诺克', DRAW: '三人分球'
}
const cardGames = ['MAHJONG', 'POKER', 'GENERIC']
const poolGames = ['EIGHT', 'NINE', 'SNOOKER', 'DRAW']
const symbols = { EIGHT: '8', NINE: '9', SNOOKER: '红', DRAW: '分' }
const defaults = () => ({ base: 1, cap: 3, draw: 'base', closed: false })
function isOnlineCardGame(game) { return game === 'MAHJONG' || game === 'POKER' }

// 桌球单机有独立页面，房间页面只允许通用记分在本机开桌。
function supportsLocalRoom(game) { return game === 'GENERIC' }

function title(room) {
  return room.game === 'MAHJONG' ? (meta[room.variant] || meta.manual).full : labels[room.game]
}

function setup(game, variant, online) {
  const pool = poolGames.includes(game)
  let capacity = 4
  let options = {}
  if (game !== 'MAHJONG') variant = 'manual'
  if (!meta[variant]) variant = 'battle'
  if (game === 'DRAW') capacity = 3
  if (game === 'EIGHT' || game === 'SNOOKER') capacity = 2
  if (game === 'EIGHT') options = { target: 5, first: 1, rule: 'winner' }
  if (game === 'SNOOKER') options = { reds: 15 }
  if (game === 'NINE') options = { linked: false }
  if (variant === 'battle') options = defaults()
  const style = pool ? (game === 'DRAW' ? 'HOST' : 'OPEN') : (supportsLocalRoom(game) && !online ? 'HOST' : 'SELF')
  return { game, variant, capacity, options, style }
}

function score(n) { return n > 0 ? '+' + n : String(n) }
function date(time) {
  const t = new Date(time)
  const pad = n => String(n).padStart(2, '0')
  return [t.getFullYear(), pad(t.getMonth() + 1), pad(t.getDate())].join('-') + ' ' + pad(t.getHours()) + ':' + pad(t.getMinutes())
}

module.exports = { labels, cardGames, poolGames, symbols, title, setup, defaults, score, date, isOnlineCardGame, supportsLocalRoom }
