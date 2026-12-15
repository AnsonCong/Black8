// Pure tournament rules shared by the draw preview, offline quick play and cloud views.
const { labels } = require('./variants')
const phases = { OPEN: '报名中', LIVE: '进行中', DONE: '已结束' }
const replies = { PENDING: '待回复', YES: '会参加', PHONE: '电话确认', NONE: '已报名' }
const changes = { DRAW: '公布签表', PLAN: '调整赛程', SCORE: '记录赛果', CORRECT: '改判',
  REFEREE: '报分授权', START: '开始计时', STOP: '撤销计时', DISPUTE: '提出争议', RESOLVE: '解除争议' }
const breakers = { winner: '胜方开球', alternate: '轮流开球', loser: '负方开球' }
const dayMs = 86400000
const dateTime = stamp => new Date(stamp + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
const calendar = stamp => dateTime(stamp).slice(0, 10)
const timeOf = stamp => dateTime(stamp).slice(11)
const stamp = (day, at) => Date.parse(day + 'T' + at + ':00+08:00')
const check = (condition, message) => { if (!condition) throw new Error(message) }

function initial(quick, now = Date.now()) {
  return { game: 'EIGHT', title: quick ? '朋友快赛' : '', race: 3, semiRace: 3, finalRace: 5,
    breaker: 'winner', reds: 15, cap: quick ? 32 : 16, province: '', city: '', venue: '', address: '',
    day: calendar(now + (quick ? 0 : dayMs)), time: quick ? timeOf(now) : '14:00', published: false,
    gold: '', silver: '', organizer: '', contactNote: '', rules: '', awardNote: '', deadline: '', checkIn: '', drawAt: '' }
}
function config(raw, quick, now = Date.now()) {
  const result = initial(quick, now)
  for (const key of Object.keys(result)) {
    if (typeof result[key] === 'number') result[key] = Number(raw[key])
    else if (typeof result[key] === 'string') result[key] = String(raw[key] || '').trim().replace(/\s+/g, ' ')
  }
  result.published = !quick && raw.published === true
  if (!result.published) result.contactNote = ''
  check(['EIGHT', 'SNOOKER'].includes(result.game), '请选择比赛项目')
  check(result.title && Array.from(result.title).length <= 28, '请填写 28 字以内的赛事名')
  check(['race', 'semiRace', 'finalRace'].every(k => Number.isInteger(result[k]) && result[k] >= 1 && result[k] <= 21), '抢局数请填 1 到 21 的整数')
  if (!quick) {
    check(result.city && result.venue && (!result.published || result.address), '请填写城市、场馆和公开赛的详细地址')
    check(Number.isInteger(result.cap) && result.cap >= 4 && result.cap <= 32, '人数上限为 4 至 32 人')
    check(result.day >= calendar(now) && Number.isFinite(stamp(result.day, result.time)), '请检查集合日期和时间')
    check(!result.drawAt || (result.deadline <= result.drawAt && result.checkIn <= result.drawAt), '抽签不能早于报名截止或签到')
    check(!Object.values(result).some(s => /\d{10,}/.test(s)), '请将联系方式填入专用电话栏')
  }
  return result
}

function cityName(values) {
  const [province, city] = Array.isArray(values) ? values : ['', values]
  const direct = /^(北京|天津|重庆|上海)市?$/.test(province)
  return String(direct ? province : city || province || '').trim().replace(/市$/, '')
}
function roster(text, used = []) {
  const names = String(text).split(/[\s,，、;；]+/).map(s => s.trim()).filter(Boolean)
  check(names.length > 0 && names.length <= 32, '每行写一位选手，最多 32 人')
  const seen = new Set(used)
  return names.map((name, i) => {
    check(Array.from(name).length <= 16, '选手昵称最多 16 个字')
    let display = name
    let suffix = 2
    while (seen.has(display)) display = name + '·' + suffix++
    seen.add(display)
    return { no: i + 1, name: display, state: 'IN', proxy: true, checked: true }
  })
}

function shuffle(order, random = Math.random) {
  const list = order.slice()
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const previous = list[i]
    list[i] = list[j]
    list[j] = previous
  }
  return list
}
function bracket(order, rules) {
  const count = order.length
  check(count >= 4 && count <= 32 && new Set(order).size === count, '请核对 4 至 32 人的参赛名单')
  const rounds = Math.ceil(Math.log2(count))
  const half = 2 ** (rounds - 1)
  const real = count - half
  let right = half
  let serial = 0
  let previous = []
  const games = []
  for (let round = 1; round <= rounds; round++) {
    const list = []
    for (let i = 0; i < 2 ** (rounds - round); i++) {
      const bye = round === 1 && Math.floor(real * (i + 1) / half) === Math.floor(real * i / half)
      const leftGame = previous[2 * i]
      const rightGame = previous[2 * i + 1]
      const a = leftGame ? leftGame.winner : order[i]
      const b = rightGame ? rightGame.winner : bye ? 0 : order[right++]
      const target = round === rounds ? rules.finalRace : round === rounds - 1 ? rules.semiRace : rules.race
      list.push({ no: bye ? -i - 1 : ++serial, a, b, round, target, bye, winner: bye ? a : 0,
        fromA: leftGame ? leftGame.no : 0, fromB: rightGame ? rightGame.no : 0,
        desk: '', day: '', at: '', minutes: 0, started: 0, ended: 0, disputed: false, referee: 0,
        x: 0, y: 0, result: '', linked: 0 })
    }
    games.push(...list)
    previous = list
  }
  return games
}
const locked = m => !!(m.bye || m.winner || m.started || m.disputed)
const ready = m => !!(m.a && m.b && !m.winner && !m.bye)
const canDraw = cup => !(cup.games || []).some(m => !m.bye && locked(m))

function validatePlans(cup, plans) {
  check(plans.length && new Set(plans.map(p => p.no)).size === plans.length, '请选择可安排的场次')
  const games = cup.games.map(g => ({ ...g }))
  plans.forEach(p => {
    const match = games.find(m => m.no === p.no)
    check(match && !locked(match), '场次已锁定，请刷新')
    check(!p.day || p.day >= cup.day, '场次日期不能早于赛事日期')
    check(Number.isInteger(p.minutes) && p.minutes >= 0 && p.minutes <= 999, '限时可留空或填写 1 至 999 分钟')
    check(Array.from(p.desk).length <= 12, '台号最多 12 个字')
    Object.assign(match, p)
  })
  const timed = games.filter(m => !m.winner && m.at && m.desk)
  timed.forEach((m, i) => {
    const t = stamp(m.day || cup.day, m.at)
    for (const other of timed.slice(i + 1)) {
      if (m.desk !== other.desk) continue
      const u = stamp(other.day || cup.day, other.at)
      check(t >= u + Math.max(other.minutes, 1) * 60000 || u >= t + Math.max(m.minutes, 1) * 60000,
        '第 ' + m.no + ' 场和第 ' + other.no + ' 场球桌时间冲突')
    }
  })
  return games
}

function validateScore(games, match, action) {
  const { x, y, forfeit } = action
  const correction = action.type === 'CORRECT'
  check(match && match.a && match.b && !match.bye, '请等上轮赛果')
  check(!!match.winner === correction, '赛果已更新')
  check(!games.some(m => [match.fromA, match.fromB].includes(m.no) && m.disputed), '请先处理上轮争议')
  if (correction) check((action.reason || '').trim(), '请说明改判原因')
  if (forfeit) check([match.a, match.b].includes(forfeit), '请选择弃权选手')
  else {
    check([x, y].every(n => Number.isInteger(n) && n >= 0 && n <= match.target) && x !== y, '请填写符合抢局数的比分，不能平局')
    check(match.minutes || Math.max(x, y) === match.target, '胜方需达到 ' + match.target + ' 局')
  }
  const winner = forfeit ? (match.a === forfeit ? match.b : match.a) : x > y ? match.a : match.b
  if (correction && winner !== match.winner) check(!games.some(g =>
    (g.fromA === match.no || g.fromB === match.no) && locked(g)), '下一场已开始，不能直接更换晋级人')
  return winner
}

// Only the quick-play page calls this reducer. Cloud changes always require a server receipt.
function advance(cup, action, now = Date.now()) {
  const games = cup.games.map(g => ({ ...g }))
  const next = { ...cup, games, revision: cup.revision + 1 }
  const { type, no } = action
  const m = games.find(g => g.no === no)
  let note = ''
  if (type === 'DRAW') {
    check(canDraw(cup) && action.order.length === cup.players.length &&
      action.order.every(n => cup.players.some(p => p.no === n)), '名单或签表已变化')
    next.games = bracket(action.order, cup)
    next.phase = 'LIVE'
  } else if (type === 'PLAN') {
    next.games = validatePlans(cup, action.plans)
  } else {
    check(m && !m.bye && (cup.phase === 'LIVE' || type === 'CORRECT'), '请检查场次')
    if (type === 'START' || type === 'STOP') {
      check(ready(m) && !m.disputed && !!m.started === (type === 'STOP'), '本场暂时不能计时')
      if (type === 'START') {
        check(!games.some(g => g.started && !g.winner && g.desk && g.desk === m.desk), '该球桌仍在比赛，请先调台')
        check(!games.some(g => [m.fromA, m.fromB].includes(g.no) && g.disputed), '请先处理上轮争议')
      }
      m.started = type === 'START' ? now : 0
    } else if (type === 'DISPUTE' || type === 'RESOLVE') {
      m.disputed = type === 'DISPUTE'
    } else if (type === 'CORRECT' || type === 'SCORE') {
      const winner = validateScore(games, m, action)
      if (type === 'CORRECT') note = m.x + '-' + m.y + ' → ' + action.reason + ' · '
      m.winner = winner
      m.x = action.forfeit ? 0 : action.x
      m.y = action.forfeit ? 0 : action.y
      m.result = action.forfeit ? 'FORFEIT' : 'SCORE'
      m.disputed = false
      if (!m.ended) m.ended = now
      note += m.x + '-' + m.y + ' · ' + winner + ' 号晋级'
      games.forEach(g => {
        if (g.fromA === no) g.a = winner
        if (g.fromB === no) g.b = winner
      })
      if (games[games.length - 1].winner) {
        check(!games.some(g => g.disputed), '还有争议未处理')
        next.phase = 'DONE'
        next.closedAt = cup.closedAt || now
      }
    } else throw new Error('不支持这项快赛操作')
  }
  next.changes = [{ type, no: no || 0, at: now, note }, ...cup.changes].slice(0, 50)
  return next
}

function roundName(round, total) {
  const left = total - round
  return ['决赛', '半决赛', '1/4 决赛'][left] || '第 ' + round + ' 轮'
}
function clockText(m, now) {
  if (!m.started || m.winner) return ''
  const elapsed = Math.max(0, Math.floor((now - m.started) / 1000))
  const seconds = m.minutes ? m.minutes * 60 - elapsed : elapsed
  if (m.minutes && seconds <= 0) return '已到时 · 待报分'
  const pad = n => String(n).padStart(2, '0')
  return (m.minutes ? '剩余 ' : '已赛 ') + pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60)
}
const table = desk => !desk ? '球桌待定' : /^\d+$/.test(desk) ? desk + ' 号台' : desk
function schedule(m, cup) {
  return [table(m.desk), m.at ? (m.day && m.day !== cup.day ? m.day.slice(5) + ' ' : '') + m.at : '时间待定',
    m.minutes ? '限时 ' + m.minutes + ' 分钟' : '不限时'].join(' · ')
}
function summary(cup, now = Date.now()) {
  const pending = cup.phase === 'OPEN' && cup.status === 'IN' && cup.reply === 'PENDING' && !cup.checked && cup.confirmUntil > now
  const next = cup.next
  return { ...cup, project: labels[cup.game], statusText: phases[cup.phase],
    when: cup.day + ' ' + cup.time, pending, due: pending ? dateTime(cup.confirmUntil) : '',
    nextLine: next ? roundName(next.round, cup.rounds) + ' · 第 ' + next.no + ' 场 · ' + schedule(next, cup) : '',
    opponent: next && (!cup.opponent || cup.opponent === '待定') ? '第 ' + (cup.me === next.a ? next.fromB : next.fromA) + ' 场胜者' : cup.opponent || '' }
}
function describe(cup, now = Date.now()) {
  const people = {}
  const roster = cup.players.map(p => {
    const replyText = p.checked ? '已签到' : p.state === 'WAIT' ? '候补' : p.state === 'OUT' ? '未参赛' :
      p.proxy ? '代录' : p.reply === 'PENDING' && cup.confirmUntil <= now ? '未回复' : replies[p.reply] || ''
    return (people[p.no] = { ...p, replyText })
  })
  const name = (no, from) => people[no] ? people[no].name : from ? '第 ' + from + ' 场胜者' : '待定'
  const last = cup.games[cup.games.length - 1]
  const total = last ? last.round : 0
  const rounds = []
  const games = cup.games.map(m => {
    const mine = !!cup.me && [m.a, m.b].includes(cup.me)
    const referee = !!cup.me && cup.me === m.referee
    const playable = ready(m)
    const outcome = !m.winner ? '' : m.bye ? '轮空晋级' : m.result === 'FORFEIT' ? '弃权晋级' : m.x + ' : ' + m.y
    const game = { ...m, left: name(m.a, m.fromA), right: m.bye ? '轮空' : name(m.b, m.fromB),
      stride: 184 * (2 ** (m.round - 1)),
      mine, refereeName: m.referee ? name(m.referee) : '主办方', canReport: !!(cup.owner || referee),
      canDispute: cup.phase === 'LIVE' && (cup.owner || referee || mine), editable: !locked(m),
      playable, clock: clockText(m, now), winnerName: m.winner ? name(m.winner) : '',
      actual: [m.started ? '实际开赛 ' + dateTime(m.started) : '', m.ended ? '结束 ' + dateTime(m.ended) : ''].filter(Boolean).join(' · '),
      stage: roundName(m.round, total), plan: schedule(m, cup), outcome,
      state: m.disputed ? '有争议' : m.bye ? '轮空' : m.winner ? '已结束' : m.started ? '比赛中' : playable ? '可开赛' : '待晋级' }
    if (!rounds[m.round - 1]) rounds.push({ round: m.round, title: game.stage, list: [] })
    rounds[m.round - 1].list.push(game)
    return game
  })
  const me = people[cup.me] || null
  const active = roster.filter(p => p.state === 'IN')
  const next = games.find(m => !m.winner && m.mine)
  const podium = last && last.winner ? [name(last.winner), name(last.winner === last.a ? last.b : last.a)] : []
  return { ...summary({ ...cup, status: me && me.state, reply: me && me.reply, checked: me && me.checked }, now),
    games, rounds, players: roster, self: me, active, podium, nextGame: next || null, canDraw: canDraw(cup),
    started: games.filter(g => !g.winner && g.started).length,
    waiting: games.filter(g => g.playable && !g.started && !g.disputed).length,
    disputes: games.filter(g => g.disputed).length, played: games.filter(g => g.winner && !g.bye).length,
    checked: active.filter(p => p.checked).length, awaiting: active.filter(p => !p.checked && p.reply === 'PENDING').length,
    confirmed: active.filter(p => p.checked || p.reply === 'YES' || p.reply === 'PHONE').length,
    untilText: cup.confirmUntil ? dateTime(cup.confirmUntil) : '', breakerText: breakers[cup.breaker],
    changes: (cup.changes || []).map(change => ({ ...change, label: changes[change.type], date: dateTime(change.at),
      by: change.actor ? name(change.actor) : '主办方' })) }
}

module.exports = { phases, breakers, calendar, stamp, dateTime, timeOf, check, config, initial, cityName, roster, shuffle, bracket, ready,
  validateScore, validatePlans, canDraw, advance, roundName, clockText, table, schedule, summary, describe }
