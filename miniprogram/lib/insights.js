const variants = require('./variants')
const { calendar, dateTime, roundName } = require('./tournament')

const categories = [{ key: 'pool', text: '桌球' }, { key: 'MAHJONG', text: '麻将' },
  { key: 'POKER', text: '扑克' }, { key: 'GENERIC', text: '通用' }]
const pool = ['EIGHT', 'SNOOKER', 'NINE']
const periods = [{ text: '近 7 天', days: 7 }, { text: '近 30 天', days: 30 }, { text: '全部时间', days: 0 }]
const scenes = [{ key: 'all', text: '全部对局' }, { key: 'day', text: '日常对局' }, { key: 'cup', text: '赛事' }]
const group = r => pool.includes(r.game) ? 'pool' : r.game
const duel = game => game === 'EIGHT' || game === 'SNOOKER'
const number = n => variants.score(Math.round(n * 10) / 10)
const percent = (n, base) => base ? Math.round(1000 * n / base) / 10 + '%' : '—'
const sum = (rows, get) => rows.reduce((total, r) => total + get(r), 0)
const count = (rows, fn) => rows.filter(fn).length

function rule(row) {
  const { game, variant } = row
  const o = row.options || {}
  if (game === 'MAHJONG' && variant === 'battle') {
    const cap = o.cap ? o.cap + ' 番封顶' : '无封顶'
    return variants.title(row) + ' · ' + o.base + ' 分底 · ' + cap + ' · 自摸加' + (o.draw === 'base' ? '底' : '番') +
      (o.closed ? ' · 门清加番' : '')
  }
  if (game === 'NINE') return variants.title(row) + (o.linked ? ' · 联动' : ' · 独立')
  return variants.title(row)
}
function games(items, category, scope = 'all') {
  if (category === 'pool') return pool.filter(g => g !== 'NINE' || scope !== 'cup')
    .map(game => ({ game, key: game, text: variants.labels[game] }))
  const choices = []
  for (const row of items) {
    if (category !== row.game) continue
    const text = rule(row)
    if (!choices.some(c => c.text === text)) choices.push({ game: row.game, text, key: text })
  }
  if (!choices.length) choices.push({ game: category, key: category, text: variants.labels[category] })
  return choices
}
function optionsFor(items, category, scope) {
  const list = games(items, category, scope)
  if (category === 'pool') {
    const nine = Array.from(new Set(items.filter(r => r.game === 'NINE').map(rule)))
    if (nine.length && scope !== 'cup') return list.filter(c => c.game !== 'NINE')
      .concat(nine.map(text => ({ game: 'NINE', key: text, text })))
  }
  return list
}
function gameKey(item) { return duel(item.game) ? item.game : rule(item) }
function filter(items, category, scope = 'all', game = '') {
  return items.filter(row => (!category || category === 'all' || group(row) === category) &&
    (scope === 'all' || (row.kind === 'CUP') === (scope === 'cup')) && (!game || row.game === game))
}
function initial(items, spec = {}) {
  const category = categories.some(c => c.key === spec.category) ? spec.category : ''
  const scope = category === 'pool' && ['cup', 'day'].includes(spec.scope) ? spec.scope : 'all'
  const rows = filter(items, category, scope, spec.game)
  const recent = rows[0]
  return { category: category || (recent && group(recent)) || 'pool', scope,
    key: recent ? gameKey(recent) : spec.game || '', period: 1, metric: 0 }
}
function rank(row) {
  if (row.place === 1) return '冠军'
  if (row.place === 2) return '亚军'
  const last = row.path[row.path.length - 1]
  return !last ? '参赛' : (2 ** (row.rounds - last.round + 1)) + ' 强'
}
function card(row) {
  const result = { id: row.id, kind: row.kind, date: dateTime(row.closedAt), title: variants.title(row),
    linked: row.kind === 'CUP', detail: '', score: '', outcome: '', positive: false }
  if (row.kind === 'CUP') {
    result.title = row.title
    result.score = rank(row)
    result.positive = row.place === 1
    result.outcome = variants.title(row) + ' · 赛事'
    const real = row.path.filter(m => m.result === 'SCORE')
    const won = count(real, m => m.won)
    result.detail = row.count + ' 人 · ' + won + ' 胜 ' + (real.length - won) + ' 负' +
      (row.path.some(m => m.result === 'BYE') ? ' · 轮空' : '') +
      (row.path.some(m => m.result === 'FORFEIT') ? ' · 弃权' : '')
    result.path = row.path.map(m => ({ no: m.no, stage: roundName(m.round, row.rounds),
      name: m.opponent ? m.opponent.name : '轮空',
      score: m.result === 'BYE' ? '直接晋级' : m.result === 'FORFEIT' ? m.won ? '对方弃权' : '我方弃权' : m.score + ' : ' + m.other }))
  } else {
    const me = row.players.find(p => p.no === row.me)
    const rest = row.players.filter(p => p.no !== row.me)
    if (!me) return null
    result.detail = rest.map(p => p.name).join('、') || '本场对局'
    if (duel(row.game) && rest.length === 1) {
      const other = rest[0].score
      result.score = me.score + ' : ' + other
      result.positive = me.score > other
      result.outcome = me.score === other ? '平' : result.positive ? '胜' : '负'
      result.detail = '对阵 ' + result.detail
    } else {
      result.score = number(me.score)
      result.positive = me.score > 0
      result.outcome = row.players.length + ' 人'
    }
  }
  return result
}
function flatten(items) {
  const rows = []
  for (const r of items) {
    if (r.kind === 'CUP') {
      for (const m of r.path) {
        if (m.result !== 'SCORE') continue
        rows.push({ id: r.id, at: m.at || r.closedAt, kind: 'cup', final: m.round === r.rounds, no: m.no,
          peers: [m.opponent], score: m.score, other: m.other, best: m.best, note: roundName(m.round, r.rounds) })
      }
    } else {
      const me = r.players.find(p => p.no === r.me)
      if (!me || r.game === 'DRAW') continue
      const peers = r.players.filter(p => p.no !== r.me)
      rows.push({ id: r.id, at: r.closedAt, kind: 'day', peers, score: me.score, best: r.best, mahjong: r.mahjong,
        other: peers.length === 1 ? peers[0].score : 0, note: '日常' })
    }
  }
  return rows.sort((a, b) => b.at - a.at || (b.no || 0) - (a.no || 0))
}
function summary(rows) {
  const wins = count(rows, r => r.score > r.other)
  const losses = count(rows, r => r.score < r.other)
  const total = rows.length
  const points = sum(rows, r => r.score)
  const best = rows.filter(r => Number.isFinite(r.best)).reduce((n, r) => Math.max(n, r.best), -1)
  let streak = 0, longest = 0
  for (const row of rows) {
    streak = row.score > row.other ? streak + 1 : 0
    longest = Math.max(streak, longest)
  }
  return { wins, losses, ties: total - wins - losses, count: total, points, best, longest,
    positive: count(rows, r => r.score > 0), days: new Set(rows.map(r => calendar(r.at))).size,
    rate: percent(wins, total), average: total ? number(points / total) : '—' }
}
function rivals(rows, competitive) {
  const map = new Map()
  for (const row of rows) {
    for (const player of row.peers) {
      if (!player || !player.peer) continue
      if (!map.has(player.peer)) map.set(player.peer, { name: player.name, key: player.peer, rows: [] })
      map.get(player.peer).rows.push(row)
    }
  }
  return Array.from(map.values()).sort((a, b) => b.rows.length - a.rows.length)
    .map(p => {
      const t = summary(p.rows)
      return { name: p.name, key: p.key, count: p.rows.length, score: competitive ? t.rate : p.rows.length + ' 场',
        note: competitive ? t.wins + ' 胜 ' + t.losses + ' 负' + (t.ties ? ' ' + t.ties + ' 平' : '') : '最近同桌 ' + calendar(p.rows[0].at) }
    })
}
function trend(rows, competitive, metric) {
  const last = rows.slice(0, 10).reverse()
  let total = metric && !competitive ? sum(rows.slice(10), r => r.score) : 0
  const dots = last.map(r => {
    total += r.score
    const value = competitive ? r.score - r.other : metric ? total : r.score
    return { value, text: competitive && !metric ? value > 0 ? '胜' : value < 0 ? '负' : '平' : number(value),
      date: calendar(r.at).slice(5), id: r.id, note: r.note }
  })
  const peak = Math.max(1, ...dots.map(d => Math.abs(d.value)))
  return dots.map(d => ({ ...d, height: 4 + Math.round(Math.abs(d.value) * 82 / peak) }))
}
function split(name, text, rows) {
  const t = summary(rows)
  return { name, text, rate: t.rate, detail: t.wins + ' 胜 ' + t.losses + ' 负' + (t.ties ? ' ' + t.ties + ' 平' : ''), count: t.count }
}
function drill(rows, key) {
  if (key === 'last') return rows.slice(0, 10)
  if (key === 'day' || key === 'cup') return rows.filter(r => r.kind === key)
  if (key === 'finals' || key === 'early') return rows.filter(r => r.kind === 'cup' && r.final === (key === 'finals'))
  if (key) return rows.filter(r => r.peers.some(p => p && p.peer === key))
  return rows
}
function analyze(items, spec, now = Date.now()) {
  const { category, scope, period, metric } = spec
  const games = optionsFor(items, category, scope)
  const gameIndex = Math.max(0, games.findIndex(g => g.key === spec.key))
  const selection = games[gameIndex]
  const days = periods[period].days
  const start = days ? calendar(now - (days - 1) * 86400000) : ''
  const records = filter(items, category, scope).filter(r => gameKey(r) === selection.key)
  const rows = flatten(records).filter(r => calendar(r.at) >= start)
  const tournaments = records.filter(r => r.kind === 'CUP' && calendar(r.closedAt) >= start)
  const aggregate = summary(rows)
  const competitive = duel(selection.game)
  const generic = category === 'GENERIC'
  const peers = rivals(rows, competitive)
  let comparison = ''
  if (rows.length >= 10 && !generic) {
    const calc = r => competitive ? (r.score > r.other ? 1 : 0) : r.score
    const recent = sum(rows.slice(0, 5), calc)
    const previous = sum(rows.slice(5, 10), calc)
    comparison = (competitive ? '近 5 场赢了 ' + recent + ' 场' : '近 5 场合计 ' + number(recent) + ' 分') +
      (recent === previous ? '，与前 5 场持平' : '，比前 5 场' + (recent > previous ? '多 ' : '少 ') +
        Math.abs(recent - previous) + (competitive ? ' 胜' : ' 分'))
  }
  const snooker = selection.game === 'SNOOKER'
  const mixedUnits = snooker && rows.some(r => r.kind === 'day') && rows.some(r => r.kind === 'cup')
  const metrics = competitive ? [ '胜负', snooker && !rows.some(r => r.kind === 'cup') ? '分差' : '局差' ] : ['每场', '累计']
  const splits = !competitive || scope === 'day' ? [] : scope === 'cup' ?
    [split('early', '决赛前各轮', drill(rows, 'early')), split('finals', '决赛', drill(rows, 'finals'))] :
    [split('day', '日常对局', drill(rows, 'day')), split('cup', '赛事交手', drill(rows, 'cup'))]
  const mahjong = category === 'MAHJONG' && rows.some(r => r.mahjong) ? {
    wins: sum(rows, r => r.mahjong ? r.mahjong.wins : 0), draws: sum(rows, r => r.mahjong ? r.mahjong.draws : 0),
    paid: sum(rows, r => r.mahjong ? r.mahjong.paid : 0), best: Math.max(0, ...rows.map(r => r.mahjong ? r.mahjong.bestFan : 0))
  } : null
  const t = aggregate
  const duels = t.wins + ' 胜 ' + t.losses + ' 负' + (t.ties ? ' ' + t.ties + ' 平' : '')
  const main = generic ? t.days + ' 天' : competitive ? t.rate : number(t.points)
  const fields = generic ? [['参与对局', t.count], ['活跃天数', t.days], ['联机同桌', peers.length]] :
    competitive ? [['有效交手', t.count], ['胜负记录', duels], ['最长连胜', t.longest]] :
      [['参与对局', t.count], ['正分场次', t.positive], ['场均得分', t.average]]
  const cups = tournaments.length ? { count: tournaments.length, gold: count(tournaments, r => r.place === 1),
    silver: count(tournaments, r => r.place === 2),
    byes: sum(tournaments, r => count(r.path, m => m.result === 'BYE')),
    forfeits: sum(tournaments, r => count(r.path, m => m.result === 'FORFEIT')) } : null
  const view = { games, gameIndex, title: selection.text, category, period, scope, competitive, generic,
    range: (start ? start + ' 至 ' + calendar(now) : '保留期内全部'), count: t.count,
    main, mainText: generic ? '活跃天数' : competitive ? '对局胜率' : '累计得分', fields, comparison, days: t.days,
    best: snooker && t.best >= 0 ? String(t.best) : '', mahjong, cups, splits, peers, mixedUnits, metrics,
    trend: generic ? [] : trend(rows, competitive, mixedUnits ? 0 : metric), metric: mixedUnits ? 0 : metric }
  return { rows, view, tournaments }
}
module.exports = { categories, periods, scenes, group, duel, rule, initial, filter, rank, card, analyze, flatten, summary, drill, optionsFor }
