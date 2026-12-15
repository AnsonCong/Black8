// Local play and previews only. Online commands carry the declared facts, never these calculated totals.
const data = require('./mahjong-data')
const { defaults } = require('./variants')

const presets = {
  qiao: { flags: ['已敲听', '清一色', '门清', '杠开'], flowers: 2 },
  qing: { flags: ['清一色', '门清', '杠开'], flowers: 3 },
  bai: { flags: ['门清', '杠开'], flowers: 3, wild: 2 },
  battle: { flags: ['清一色', '杠上花', '海底', '门清'] },
  river: { flags: ['清一色', '门清'] },
  mcr: { flags: ['清一色', '不求人', '妙手回春'], flowers: 2 }
}

function empty() { return { kongs: [], won: [] } }
function draft(seat, type = 'HU') {
  return type === 'KONG' ? { type, seat, payer: 0, kong: '暗杠' } :
    { type, seat, payer: 0, flags: [], flowers: 0, root: 0, wild: 0, repeat: {} }
}

function example(variant, options) {
  const hands = empty()
  if (variant === 'battle' || variant === 'river') hands.kongs.push({ seat: 3, kind: '暗杠' })
  if (variant === 'river') hands.kongs.push({ seat: 2, kind: '引杠' })
  const room = { variant, options: variant === 'battle' ? { ...defaults(), ...options } : {}, hands }
  const form = { ...draft(3), ...presets[variant] }
  return { room, form, result: variant === 'manual' ? null : calculate(room, form) }
}

function pointsOf(hands, n) {
  return hands.kongs.reduce((v, k) => v + (k.seat === n ? k.kind === '暗杠' ? 2 : 1 : 0), 0)
}

function calculate(room, form) {
  const k = room.variant
  const o = room.options || {}
  const hands = room.hands || empty()
  const { type, seat, payer, flags = [], flowers = 0, root = 0, wild = 0, repeat = {}, kong } = form
  const draw = !payer
  const p = new Set(flags)
  const has = n => p.has(n)
  const active = [1, 2, 3, 4].filter(n => k !== 'battle' || !hands.won.includes(n))
  const payers = draw ? active.filter(n => n !== seat) : [payer]
  const rods = hands.kongs.filter(n => n.seat === seat)
  const open = rods.some(n => n.kind !== '暗杠')
  const result = {
    ...form, lines: [], ignored: [], deltas: [0, 0, 0, 0], fan: 0, caption: '',
    ruleVersion: data.version, error: '', title: seat + ' 号' + (type === 'KONG' ? kong : draw ? '自摸' : '胡牌 · ' + payer + ' 号点炮')
  }
  const fail = msg => ({ ...result, error: msg })
  const add = (n, v) => { result.fan += v; result.lines.push(n + ' +' + v + ' 番') }
  const extra = names => names.forEach(n => { if (has(n)) add(n, 1) })
  const pay = (n, v) => { result.deltas[n - 1] -= v; result.deltas[seat - 1] += v }
  const skip = msg => result.ignored.push(msg)
  if (k === 'battle' ? hands.won.length >= 3 : k !== 'river' && hands.won.length) return fail('请先开下一局')
  if (!active.includes(seat) || payer === seat || (!draw && !active.includes(payer))) return fail('请重新选择在场玩家')
  let each = 0
  if (type === 'KONG') {
    if (!['battle', 'river'].includes(k)) return fail('此玩法不单独记杠')
    if (rods.length >= 4) return fail('本局杠数已满')
    if (k === 'river') {
      if (hands.won.includes(seat) && kong === '引杠') return fail('胡牌后不能开直杠')
      add(kong, kong === '暗杠' ? 2 : 1)
      result.lines.push('本次只登记杠番，之后随胡牌结算')
      result.caption = '登记杠番'
    } else {
      if ((kong === '引杠') !== !draw) return fail('请选择放杠者')
      each = o.base * (kong === '加杠' ? 1 : 2)
      result.lines.push(kong + '每家 ' + each + ' 分，之后胡牌自动计根')
      result.caption = '杠分单列'
    }
  } else if (k === 'battle') {
    if (has('门清') && open) return fail('明杠后不能选门清')
    if (has('七对') && (rods.length || has('大对子') || has('金钩钓') || has('杠上花'))) return fail('七对不能同时有开杠或大对子')
    const roots = root + (rods.length || Number(has('杠上花')))
    if (roots > (has('七对') ? 3 : 4)) return fail('请核对根数，已记杠自动算根')
    if (has('清一色')) add('清一色', 2)
    if (has('七对')) add('七对', 2)
    if (has('大对子') || has('金钩钓')) add('大对子', 1)
    extra(['杠上花', '杠上炮', '抢杠', '金钩钓', '海底'])
    if (roots) add('带根 × ' + roots, roots)
    if (has('门清')) o.closed ? add('门清', 1) : skip('门清按本桌约定不单独加番')
    if (draw && o.draw === 'fan') add('自摸', 1)
    const bonus = draw && o.draw === 'base' ? o.base : 0
    const n = o.cap ? Math.min(result.fan, o.cap) : result.fan
    result.paidFan = n
    if (bonus) result.lines.push('自摸加底 +' + bonus + ' 分')
    if (result.fan > n) skip('共 ' + result.fan + ' 番，按 ' + n + ' 番封顶')
    if (rods.length) skip('已记杠算根，不再收杠分')
    if (has('杠上花') && !rods.length) skip('自动带入一根，未含杠分')
    each = o.base * Math.pow(2, n) + bonus
    result.lines.push(o.base + ' × 2^' + n + (bonus ? ' ＋ ' + bonus : '') + ' ＝ ' + each + ' 分')
    if (n < result.fan) result.caption = result.fan + ' 番 → ' + n + ' 番封顶'
  } else if (k === 'river') {
    const clear = has('清一色')
    const pong = has('碰碰胡')
    if (clear && pong) add('清碰', 12)
    else if (clear) add('清一色', 6)
    else if (pong) add('碰碰胡', 4)
    else add('基本胡', 1)
    if (has('门清')) {
      if (!draw || open) return fail('仅门清自摸加番')
      add('门清自摸', 1)
    }
    if (pointsOf(hands, seat)) add('自己的杠番', pointsOf(hands, seat))
    payers.forEach(n => {
      const v = result.fan + pointsOf(hands, n)
      pay(n, v)
      result.lines.push(n + ' 号付 ' + v + ' 分，含本人杠番 ' + pointsOf(hands, n))
    })
    result.caption = '每份起算 ' + result.fan + ' 番'
  } else if (k === 'mcr') {
    if (draw) p.add('自摸')
    if (has('无番和') && p.size > 1) return fail('无番和不能与其他番种同算')
    if (data.mMode[draw ? 'shoot' : 'draw'].some(has)) return fail('请核对自摸或点和')
    for (const group of data.soloGroups) if (group.filter(has).length > 1) return fail('所选番种互斥')
    for (const [left, right, reason] of data.conflicts) {
      if (left.split(' ').some(has) && right.split(' ').some(has)) return fail(reason)
    }
    if (has('杠上开花') && !['明杠', '暗杠', '双明杠', '双暗杠', '三杠', '四杠'].some(has)) return fail('请补选开杠类型')
    const excluded = {}
    p.forEach(n => {
      if (data.mIncludes[n]) data.mIncludes[n].split(' ').forEach(t => { excluded[t] = n })
    })
    if (has('明杠') && has('暗杠') && !excluded['明杠'] && !excluded['暗杠']) {
      add('一明一暗杠', 6)
      excluded['明杠'] = excluded['暗杠'] = '一明一暗杠'
    }
    for (const n of p) {
      if (!data.mValues[n]) return fail('不支持的番种')
      if (excluded[n]) { skip(n + '已由' + excluded[n] + '包含'); continue }
      const count = repeat[n] || 1
      add(n + (count > 1 ? ' × ' + count : ''), data.mValues[n] * count)
    }
    if (result.fan < 8) return fail('还差 ' + (8 - result.fan) + ' 番起和，花牌不计')
    if (flowers) result.lines.push('花牌 +' + flowers + ' 分')
    const total = result.fan + flowers
    result.lines.push('每家底分 8，另计 ' + total + ' 番分')
    for (const i of active) if (i !== seat) pay(i, 8 + (draw || i === payer ? total : 0))
    result.caption = result.fan + ' 番' + (flowers ? ' ＋ ' + flowers + ' 花' : '')
  } else if (['qiao', 'qing', 'bai'].includes(k)) {
    const knock = k === 'qiao'
    const mix = k === 'qing'
    const clear = has('清一色')
    const half = has('混一色')
    const pong = has('碰碰胡')
    if (knock && !has('已敲听')) return fail('请确认已敲听')
    if (mix) {
      if (!clear && !half && !pong && !has('字碰') && !has('乱风向')) return fail('本桌不收平胡，请选大牌')
      const le = has('字碰') ? 4 : has('乱风向') || (clear && (pong || has('门清'))) ? 2 : clear || (half && pong) ? 1 : 0
      if (le) {
        each = le * 10
        result.le = le
        result.lines.push(le + ' 勒 × 10 ＝ ' + each + ' 分')
        result.caption = le + ' 勒'
        skip('按最高勒子牌直接结算，不再叠加花与其他番')
      }
    }
    if (k === 'bai') {
      if (!draw) return fail('百搭只能自摸')
      if (has('四百搭')) add('四百搭', 2)
      else {
        if (!wild) add('无百搭', 1)
        if (has('跑百搭') && !wild) return fail('跑百搭要有代牌')
        extra(['跑百搭'])
      }
    }
    if (!each) {
      if ((clear || half) && pong) add(clear ? '清碰' : '混碰', clear ? 3 : 2)
      else {
        if (clear) add('清一色', 2)
        extra(['混一色', '碰碰胡'])
      }
      extra(['门清', '杠开', '大吊车', '天敲', '海底捞月'])
      if (knock && !result.fan && flowers && flowers < (draw ? 2 : 3)) return fail('普通牌按二摸三铳')
      const base = knock ? (flowers ? (flowers + 1) * 10 : 100) : (mix ? 2 : 1) + flowers + wild
      const n = k === 'bai' ? Math.min(result.fan, 3) : result.fan
      const raw = base * Math.pow(2, n) * (has('抢杠') ? 3 : 1)
      each = knock ? raw : Math.min(raw, mix ? 10 : 40)
      result.paidFan = n
      result.lines.unshift('含底及花共 ' + base + ' 分')
      if (n < result.fan) skip('百搭封顶 3 番')
      if (each < raw) skip('每家原为 ' + raw + ' 分，封顶 ' + each + ' 分')
      result.lines.push(base + ' × 2^' + n + (has('抢杠') ? ' × 3' : '') + ' ＝ ' + raw + ' 分')
      result.caption = n + ' 番 · ' + Math.pow(2, n) + ' 倍'
    }
  } else return fail('请切换至手动记分')
  if (each) {
    result.each = each
    payers.forEach(n => pay(n, each))
  }
  if (!result.caption) result.caption = result.fan + ' 番'
  result.total = result.deltas[seat - 1]
  return result
}

module.exports = { empty, draft, example, calculate, pointsOf }
