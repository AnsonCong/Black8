const game = require('./game')

const filters = [
  { code: 'all', name: '全部' }, { code: 'eight', name: '八球' },
  { code: 'nine', name: '追分' }, { code: 'snooker', name: '斯诺克' }
]

function formatDate(timestamp) {
  const date = new Date(timestamp)
  const pad = n => n < 10 ? '0' + n : '' + n
  return date.getFullYear() + '.' + pad(date.getMonth() + 1) + '.' + pad(date.getDate()) +
    '  ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}

function summary(record) {
  const { config, board, mode, id } = record
  return {
    id, mode, title: game.MODES[mode].title,
    date: formatDate(record.ended), time: game.clockText(record.elapsed),
    rule: game.ruleText(mode, config), names: config.names.join(' · '),
    scores: board.scores.join(' : '), outcome: game.resultText(config.names, board.scores)
  }
}

function overview(records) {
  const total = records.reduce((sum, item) => sum + item.elapsed, 0)
  const minutes = Math.floor(total / 60000)
  return {
    matches: records.length,
    time: minutes >= 60 ? Math.floor(minutes / 60) + '时' + minutes % 60 + '分' :
      (minutes ? minutes + '分' : Math.floor(total / 1000) + '秒'),
    best: records.reduce((best, item) => Math.max(best, ...(item.board.best || [0])), 0)
  }
}

function streak(racks, i) {
  let current = 0
  let best = 0
  for (const winner of racks) {
    current = Number(winner) === i ? current + 1 : 0
    best = Math.max(best, current)
  }
  return best
}

function players(record) {
  const { mode, config, board } = record
  const leaders = game.leaders(board.scores)
  return config.names.map((name, index) => {
    const score = board.scores[index]
    const rank = board.scores.filter(n => n > score).length + 1
    let stat = '第 ' + rank + ' 名'
    if (mode === 'eight') stat = '最多连胜 ' + streak(board.racks, index) + ' 局'
    if (mode === 'snooker') stat = '最高单杆 ' + board.best[index]
    return {
      name, index, score, stat, rank,
      winner: leaders.length < config.names.length && leaders.includes(index)
    }
  })
}

function rivalry(record, records) {
  const [a, b] = record.config.names
  if (record.config.names.length !== 2 || a === b) return null
  const wins = [0, 0]
  let draws = 0
  for (const item of records) {
    if (item.mode !== record.mode || item.config.names.length !== 2) continue
    const names = item.config.names
    if (!names.includes(a) || !names.includes(b)) continue
    const [x, y] = item.board.scores
    if (x === y) draws++
    else wins[names[x > y ? 0 : 1] === a ? 0 : 1]++
  }
  const total = wins[0] + wins[1] + draws
  return total >= 2 ? { wins, draws, total } : null
}

module.exports = { filters, summary, overview, players, rivalry }
