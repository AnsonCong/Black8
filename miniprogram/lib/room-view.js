const { title, score, date, cardGames } = require('./variants')
const { meta, groups, guide, how, mValues } = require('./mahjong-data')
const mj = require('./mahjong')

function setupInfo(input) {
  const cards = cardGames.includes(input.game)
  const o = input.options
  let short = meta[input.variant].short
  if (input.variant === 'battle') {
    short = o.base + ' 分底 · 自摸加' + (o.draw === 'base' ? '底' : '番') +
      (o.cap ? ' · ' + o.cap + ' 番封顶' : ' · 不封顶') + (o.closed ? ' · 门清加番' : '')
  }
  const adjustable = ['NINE', 'POKER', 'GENERIC'].includes(input.game)
  return { cards, short, adjustable, group: meta[input.variant].group,
    choices: groups[meta[input.variant].group].ids.map(id => ({ id, name: meta[id].name })) }
}

function named(text, players) {
  return text.replace(/([1-8]) 号/g, (raw, n) => {
    const player = players && players[Number(n) - 1]
    return player ? n + ' 号 ' + player.nickname : raw
  })
}

function eventItem(e, players, displayHand) {
  const d = e.detail || {}
  const changes = d.deltas || []
  const big = Math.max(0, ...changes)
  const small = Math.min(0, ...changes)
  const amount = big || small
  const rawSummary = e.rawSummary || e.summary
  return {
    ...e, displayHand, rawSummary, summary: named(rawSummary, players), amount: amount ? score(amount) : '', negative: amount < 0,
    badge: ({ HU: '胡', KONG: '杠', REVERSE: '撤', POOL_UNDO: '撤', FINISH: '报', RACK: '局' })[e.type] || '记',
    sub: (e.type === 'FINISH' ? '共 ' : '第 ') + displayHand + ' 局' + (e.reversed ? ' · 已撤回' : e.type === 'HU' ?
      ' · ' + (d.le ? d.le + ' 勒' : (d.paidFan === undefined ? d.fan : d.paidFan) + ' 番') : ' · ' + e.actor + ' 号记录')
  }
}

function eventList(room, players, items = room.events || []) {
  // 八球整场共享一个服务端 handNo，用于连续撤销。由当前胜局总数倒推每笔的实际局次，
  // 翻页时也从最新一笔开始，撤销和重记显示的是同一局。保留原 handNo 用于校验操作。
  const eight = room.game === 'EIGHT'
  let rack = room.handCount
  const reversed = new Set()
  return items.map(item => {
    if (item.type === 'POOL_UNDO' || item.type === 'REVERSE') reversed.add(item.targetSeq)
    if (eight && item.type === 'POOL_UNDO') rack++
    const event = reversed.has(item.seq) ? { ...item, reversed: true } : item
    const number = eight ? rack : item.type === 'FINISH' ? room.handCount : item.handNo
    if (eight && item.type === 'RACK') rack--
    return eventItem(event, players, number)
  })
}

function table(room) {
  const info = setupInfo(room)
  const host = room.hostSeat === room.mySeat
  const smart = room.game === 'MAHJONG' && room.variant !== 'manual'
  const hands = room.hands || mj.empty()
  const desk = room.capacity === 4 && info.cards
  const places = ['south', 'west', 'north', 'east']
  const players = Array.from({ length: room.capacity }, (_, i) => {
    const n = i + 1
    const user = room.seats.find(s => s.seat === n)
    const mark = user ? Array.from(user.nickname)[0] : '+'
    const relative = (n - room.mySeat + room.capacity) % room.capacity
    const times = hands.won.filter(seat => seat === n).length
    return { ...user, seat: n, mark, empty: !user, host: room.hostSeat === n, me: n === room.mySeat && !room.local,
      location: desk ? places[relative] : '', relative, retired: room.variant === 'battle' && !!times,
      points: user ? (info.cards || room.game === 'NINE' ? score(user.score) : String(user.score)) : '',
      viewed: !!(room.board && room.board.seen && room.board.seen.includes(n)),
      won: times, kongValue: mj.pointsOf(hands, n) }
  })
  const ranking = players.slice().sort((a, b) => b.score - a.score || a.seat - b.seat)
  const active = players.filter(p => !p.proxy)
  const remaining = active.filter(s => !s.confirmed).length
  const board = room.board || {}
  const locked = room.variant === 'battle' ? hands.won.length >= 3 :
    smart && room.variant !== 'river' ? hands.won.length > 0 : !!board.end || board.on === 8
  // 联机各自记分只扣本人，房主还可以代没有登录的座位给分。
  const payers = info.cards && !smart && room.style === 'SELF'
    ? players.filter(p => !p.empty && (room.local || p.me || (host && p.proxy)))
    : []
  const events = eventList(room, players)
  const last = events.find(e => e.handNo === room.handNo && e.detail.deltas && !e.reversed &&
    !['REVERSE', 'POOL_UNDO'].includes(e.type))
  const mySeat = players[room.mySeat - 1]
  let tip = room.style === 'HOST' ? '由房主统一填写各家分数' : '点对方记一笔，我减分，对方加分'
  if (payers.length > 1) tip = room.local ? '点收分人，再选给分人和分数' : '点收分人，可从自己或代记位给分'
  if (smart) tip = host ? '点谁的座位，就给谁记胡牌' : '点自己的座位，记录胡牌'
  if (locked) tip = info.cards ? '本局已结束，房主可开下一局或结束对局' : '已达到结束条件，可撤回或生成战报'
  const snooker = ['自选彩球', '红球', '黄球', '绿球', '棕球', '蓝球', '粉球', '黑球', '本局结束']
  const on = board.on
  const invite = room.invite
  return {
    duel: room.capacity === 2 && room.mySeat === 2 ? players.slice().reverse() : players,
    ...info, host, smart, players, payers, ranking, remaining, locked, desk, tip, events, last: last || null,
    directScore: room.game === 'POKER' || room.game === 'GENERIC',
    receiverColumns: Math.min(4, players.length - (payers.length === 1 ? 1 : 0)),
    recent: events.find(e => e.type !== 'FINISH') || null,
    drawn: board.seen || [], registered: !!(board.seen || []).includes(room.mySeat),
    suits: snooker.map((name, value) => ({ name: name[0], value, disabled: !board.turn || !value || value > 7 ||
      (on === 0 ? value < 2 : value !== on) })).slice(1, 8),
    tableValue: on <= 1 ? board.reds * 8 + 27 + (on === 0 ? 7 : 0) : on >= 2 ? 28 - (on - 1) * on / 2 : 0,
    goal: snooker[on] || '', fouls: [4, 5, 6, 7].filter(v => v >= on),
    canEnter: !locked && (host || (room.style === 'SELF' && !mySeat.retired)),
    canKong: room.variant === 'river' || room.variant === 'battle',
    name: title(room), inviteValid: !!invite && Date.now() < invite.expiresAt,
    total: room.seats.reduce((sum, s) => sum + s.score, 0),
    canUndo: !!last && (host || !info.cards || (last.actor === room.mySeat && Date.now() - last.createdAt < 30000)),
    canNext: host && info.cards && room.hasCurrent,
    date: date(room.closedAt || room.createdAt)
  }
}

function detail(result, players, variant) {
  const deltas = result.deltas || []
  return {
    ...result, totalText: score(result.total === undefined ? Math.max(0, ...deltas) : result.total),
    title: variant ? named(result.title, players) : result.title,
    asset: variant ? groups[meta[variant].group].ids[0] : 'manual',
    paid: players.map((p, i) => ({ seat: p.seat, nickname: p.nickname, amount: score(deltas[i] || 0), n: deltas[i] || 0 })),
    caption: result.caption || (result.le ? result.le + ' 勒' : result.fan === undefined ? '分数变化' :
      (result.paidFan !== undefined && result.paidFan < result.fan ? result.fan + ' 番 → ' + result.paidFan + ' 番封顶' : result.fan + ' 番')),
    lines: result.lines || [], ignored: result.ignored || []
  }
}

function receipt(room, t, item) {
  const record = detail({ ...item.detail, title: item.summary }, t.players)
  if (!t.cards && item.amount) record.totalText = item.amount
  const canUndo = t.canUndo && t.last && t.last.seq === item.seq && room.state === 'PLAYING'
  return {
    ...record, handNo: item.displayHand, unit: room.game === 'EIGHT' ? '局' : '分',
    seq: item.seq, reversed: !!item.reversed, canUndo: !!canUndo,
    asset: t.cards ? groups[meta[room.variant].group].ids[0] : ''
  }
}

function rules(variant, options) {
  const m = meta[variant]
  const opt = variant === 'battle' ? { ...require('./variants').defaults(), ...options } : {}
  const { room, result } = mj.example(variant, opt)
  const list = guide[variant].map(([name, value, text]) => ({ name, value, text }))
  let steps = how[variant]
  let formula = m.formula
  if (variant === 'battle') {
    if (opt.draw === 'fan') Object.assign(list.find(item => item.name === '自摸'),
      { value: '1 番', text: '本桌先加番再封顶，不另加底' })
    if (opt.closed) Object.assign(list.find(item => item.name === '门清'),
      { value: '1 番', text: '本桌门清加一番，明杠后不计' })
    formula = opt.base + ' × 2ⁿ ' + (opt.draw === 'base' ? '＋ 自摸底分' : '')
    steps = [
      ['先加番，再封顶', '清一色、七对各 2 番，大对子 1 番。清一色可以叠加后两者中的一种。每根再加 1 番。' +
        (opt.closed ? '本桌门清加 1 番。' : '门清不单独翻番。')],
      ['算每家应付', '每番翻倍，' + (opt.cap ? opt.cap + ' 番封顶。' : '不设封顶。') +
        (opt.draw === 'base' ? '自摸在封顶后再加 ' + opt.base + ' 分。' : '自摸先加 1 番再封顶。')],
      ['单独记杠', '暗杠和加杠由在场玩家给分，引杠只由放杠者给分。已记杠算根，胡牌时不重复收杠分。']
    ]
  }
  const names = ['青竹', '小满', '阿橙', '阿澈'].map((nickname, i) => ({ nickname, seat: i + 1 }))
  const example = result || { title: '青竹 → 阿橙', total: 8, deltas: [-8, 0, 8, 0], lines: ['给分人 −8 分，收分人 +8 分'] }
  return {
    ...m, variant, formula, list, short: setupInfo({ ...room, game: 'MAHJONG' }).short,
    steps: [[variant === 'manual' ? '谁能记分' : '先看能不能胡', m.elig], ...steps, ['四家怎么分', m.pay]]
      .map(([label, text]) => ({ label, text })),
    sample: detail(example, names, variant),
    types: groups[m.group].ids.map(id => ({ id, name: meta[id].name }))
  }
}

function filter(list, query, tier) {
  function norm(s) { return s.replace(/么/g, '幺').replace(/胡/g, '和').replace(/门清/g, '门前清').replace(/杠开|杠上花/g, '杠上开花') }
  return list.filter(row => (!tier || mValues[row.name] === tier) && norm(row.name + row.value + row.text).includes(norm(query.trim())))
}

module.exports = { setupInfo, table, eventList, rules, detail, receipt, filter }
