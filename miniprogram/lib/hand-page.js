const mj = require('./mahjong')
const view = require('./room-view')
const data = require('./mahjong-data')
const device = require('./device')

const exclusive = [
  ['清一色', '混一色'], ['七对', '大对子'], ['七对', '杠上花'], ['七对', '金钩钓'],
  ['门清', '大吊车', '金钩钓'], ['杠上炮', '抢杠'], ['乱风向', '字碰']
]

function remove(form, list) {
  form.flags = form.flags.filter(v => !list.includes(v))
  for (const key of list) delete form.repeat[key]
}

function toggle(k, f, n) {
  if (k === 'river' && n !== '门清') {
    remove(f, ['清一色', '碰碰胡'])
    if (n === '清碰') f.flags.push('清一色', '碰碰胡')
    else if (n !== '基本胡') f.flags.push(n)
    return
  }
  if (f.flags.includes(n)) {
    remove(f, [n])
    if (n === '已敲听') remove(f, ['天敲'])
    if (n === '大对子') remove(f, ['金钩钓'])
    return
  }
  if (k === 'mcr') {
    if (n === '无番和') remove(f, f.flags)
    else remove(f, ['无番和'])
    for (const g of data.soloGroups) if (g.includes(n)) remove(f, g)
  } else {
    for (const g of exclusive) if (g.includes(n)) remove(f, g)
    if (n === '天敲' && !f.flags.includes('已敲听')) f.flags.push('已敲听')
    if (n === '金钩钓' && !f.flags.includes('大对子')) f.flags.push('大对子')
    if (['字碰', '乱风向'].includes(n)) remove(f, ['清一色', '混一色', '碰碰胡'])
    if (['清一色', '混一色', '碰碰胡'].includes(n)) remove(f, ['字碰', '乱风向'])
    if (n === '四百搭') { f.flags = []; f.wild = 0 }
    else remove(f, ['四百搭'])
    if (n === '跑百搭' && !f.wild) f.wild = 1
  }
  f.flags.push(n)
}

function flagRows(room, f) {
  const k = room.variant
  const chosen = f.flags
  const draw = !f.payer
  const opt = room.options
  const rods = room.hands.kongs.filter(q => q.seat === f.seat)
  const opened = rods.some(q => q.kind !== '暗杠')
  const sections = []
  function group(title, entries, sub, columns) {
    const items = entries.map(([name, badge, disabled]) => {
      let active = chosen.includes(name)
      if (k === 'river' && name !== '门清') {
        const clear = chosen.includes('清一色')
        const pong = chosen.includes('碰碰胡')
        active = (clear && pong ? '清碰' : clear ? '清一色' : pong ? '碰碰胡' : '基本胡') === name
      }
      if (name === '无百搭') active = !f.wild && !chosen.includes('四百搭')
      return { name, badge, disabled: !!disabled, active }
    })
    sections.push({ title, sub, items, columns: columns || 3 })
  }
  if (k === 'battle') {
    group('基本牌型', [['清一色', '+2 番'], ['七对', '+2 番', rods.length], ['大对子', '+1 番']], '不选按平和')
    const add = draw ? [['杠上花', '+1 番']] : [['杠上炮', '+1 番'], ['抢杠', '+1 番']]
    group('其他条件', add.concat([['海底', '+1 番'], ['门清', opt.closed ? '+1 番' : '不加番', opened], ['金钩钓', '+1 番']]),
      '可多选', draw ? 4 : 3)
  } else if (k === 'river') {
    group('基本牌型', [['基本胡', '1 番'], ['碰碰胡', '4 番'], ['清一色', '6 番'], ['清碰', '12 番']], '四选一', 4)
    if (draw) group('其他条件', [['门清', '+1 番', opened]], '仅门清自摸加番', 1)
  } else if (k === 'mcr') {
    const base = draw ? ['清一色', '不求人', '妙手回春', '杠上开花', '暗杠', '明杠'] :
      ['清一色', '门前清', '海底捞月', '抢杠和', '和绝张', '无番和']
    const common = Array.from(new Set(chosen.concat(base, ['混一色', '碰碰和', '七对'])))
    group('番种', common.map(n => [n, data.mValues[n] + ' 番']), '全部 81 种 ›')
  } else if (k === 'bai') {
    group('牌型和条件', [['门清', '+1 番'], ['跑百搭', '+1 番'], ['大吊车', '+1 番'],
      ['杠开', '+1 番'], ['无百搭', '自动判定', true], ['四百搭', '2 番']], '最多 3 番')
  } else {
    const knock = k === 'qiao'
    const basic = [['清一色', knock ? '+2 番' : '1 勒'], ['混一色', '+1 番'], ['碰碰胡', '+1 番']]
    if (!knock) basic.push(['乱风向', '2 勒'], ['字碰', '4 勒'])
    group('基本牌型', basic, knock ? '混碰、清碰自动合并' : '不收平胡')
    const add = [['门清', '+1 番']]
    if (draw) add.push(['杠开', '+1 番'], ['大吊车', '+1 番'])
    else if (knock) add.push(['抢杠', '总分 ×3'])
    if (knock) add.push(['天敲', '+1 番'])
    else if (draw) add.push(['海底捞月', '+1 番'])
    group('其他条件', add, '可多选', add.length === 4 ? 4 : 3)
  }
  return sections
}

function counters(room, f) {
  const k = room.variant
  const list = []
  const field = (key, title, sub, max, value, min = 0) => {
    list.push({ key, title, sub, max, min, value: value === undefined ? f[key] : value })
  }
  if (k === 'battle') {
    const rods = room.hands.kongs.filter(q => q.seat === f.seat).length
    const count = rods || Number(f.flags.includes('杠上花'))
    const max = (f.flags.includes('七对') ? 3 : 4) - count
    f.root = Math.min(f.root, Math.max(0, max))
    field('root', '另有几根', rods ? '已记杠 ' + rods + ' 个，自动算根' : count ? '杠上花已带入 1 根' : '四张相同牌为一根', max)
  } else if (k === 'mcr') {
    field('flowers', '花牌', '每花 1 分，不能凑 8 番', 8)
    f.flags.filter(n => data.mRepeats[n]).forEach(n => field(n, n + '次数', '按实际组合填写', data.mRepeats[n], f.repeat[n] || 1, 1))
  } else if (k === 'bai') {
    field('flowers', '普通花数', '不含代牌花', 44)
    if (!f.flags.includes('四百搭')) field('wild', '百搭代牌', '每张代牌另加 1 花', 3)
  } else if (k === 'qiao') {
    field('flowers', '合计花数（含杠花）', f.flowers ? '底分 10 分，每花加 10 分' : '零花按无花果计，基数 100 分', 44)
  } else if (k !== 'river') field('flowers', '合计花数', '含杠花，点规则可查花值', 44)
  return list
}

function pairForm(table, from, seat, points = '') {
  // 只在另一方唯一时自动补齐，避免一键记分时把分记给默认的第一位玩家。
  if (!from) {
    const options = table.payers.filter(p => p.seat !== seat)
    if (options.length === 1) from = options[0].seat
  }
  if (!seat && from && table.players.length === 2) seat = table.players.find(p => p.seat !== from).seat
  return { type: 'PAIR', from, seat, points }
}

function playerLabel(player) {
  if (!player) return ''
  if (player.me) return '我'
  return player.proxy ? player.nickname : player.seat + ' 号 ' + player.nickname
}

function manualPreview(f, players, payers = players) {
  const d = players.map(() => 0)
  const pair = f.type === 'PAIR'
  let error = ''
  if (pair) {
    if (!payers.some(p => p.seat === f.from)) error = '请选择给分人'
    else if (!players.some(p => p.seat === f.seat && !p.empty) || f.from === f.seat) error = '请选择收分人'
    else if (!/^[1-9]\d{0,3}$/.test(String(f.points))) error = '请填写 1 至 9999 的整数'
    else {
      d[f.from - 1] = -Number(f.points)
      d[f.seat - 1] = Number(f.points)
    }
  } else {
    f.changes.forEach((val, i) => {
      if (val !== '' && !/^[+-]?\d{1,4}$/.test(String(val))) error = '每家应填写 4 位以内的整数'
      else d[i] = Number(val)
    })
    const net = d.reduce((a, b) => a + b, 0)
    if (!error && net) error = '还差 ' + (net > 0 ? '−' : '+') + Math.abs(net) + ' 分平衡'
    if (!error && !d.some(n => n)) error = '至少一人加分，一人减分'
  }
  return {
    error, deltas: d, total: d.reduce((a, n) => a + Math.max(n, 0), 0),
    title: pair ? f.from + ' 号 → ' + f.seat + ' 号' : '全桌增减分', caption: '合计平衡', lines: []
  }
}

function present(room, table, f) {
  const hu = f.type === 'HU'
  const manual = f.type === 'PAIR' || f.type === 'VECTOR'
  const steppers = hu ? counters(room, f) : []
  const r = manual ? manualPreview(f, table.players, table.payers) : mj.calculate(room, f)
  if (f.type === 'PAIR') {
    r.fromLabel = playerLabel(table.players[f.from - 1])
    r.toLabel = playerLabel(table.players[f.seat - 1])
  }
  return {
    form: f, groups: hu ? flagRows(room, f) : [], counters: steppers,
    knocked: hu && f.flags.includes('已敲听'),
    ownKong: !!room.hands && room.hands.kongs.some(g => g.seat === f.seat),
    needKong: hu && room.variant === 'battle' && f.flags.includes('杠上花'),
    preview: view.detail(r, table.players, room.variant)
  }
}

const actions = {
  openEntry(e) {
    const { room, table } = this.data
    const ds = e.currentTarget.dataset
    const type = ds.type || (table.smart ? 'HU' : room.style === 'HOST' ? 'VECTOR' : 'PAIR')
    const own = room.mySeat
    if (type === 'VECTOR' && !table.host) return device.tip('本桌由房主统一记分')
    if (!table.canEnter && type !== 'VECTOR') return device.tip('暂时无法记分')
    let form
    if (type === 'PAIR') {
      const seat = Number(ds.seat) || 0
      if (!room.local && seat === own && table.payers.length === 1) return device.tip('请点选另一位玩家')
      form = pairForm(table, room.local || seat === own ? 0 : own, seat)
    } else if (type === 'VECTOR') form = { type, changes: room.seats.map(() => '') }
    else {
      const seat = Number(ds.seat) || (table.host ? table.players.find(p => !p.retired).seat : own)
      if (!table.host && own !== seat) return device.tip('请记自己的牌，房主可代记')
      if (table.players[seat - 1].retired) return device.tip('该玩家本局已经胡牌')
      form = mj.draft(seat, type)
      if (type === 'HU' && room.variant === 'qiao') form.flags.push('已敲听')
    }
    this._entryVersion = room.seq
    this._savedHu = null
    this.setData({ screen: 'entry', navTitle: this.entryTitle(form), ...present(room, table, form) })
    this.resetScroll()
  },
  entryTitle(f) {
    return f.type === 'HU' ? '记胡牌' : f.type === 'KONG' ? '记杠' : '记一笔'
  },
  updateDraft(f) {
    this.setData(present(this.data.room, this.data.table, f))
  },
  changeEntry(e) {
    const { cmd, value, field, delta, index } = e.currentTarget.dataset
    const { room, table } = this.data
    if (!this.data.form || this.data.busy) return
    const f = JSON.parse(JSON.stringify(this.data.form))
    const k = room.variant
    const other = table.players.find(p => !p.retired && p.seat !== f.seat)
    if (cmd === 'flag') toggle(k, f, value)
    if (cmd === 'method') {
      const draw = value === 'draw'
      f.payer = draw ? 0 : other.seat
      remove(f, k === 'mcr' ? (draw ? data.mMode.shoot : data.mMode.draw) :
        draw ? ['抢杠', '杠上炮'] : ['杠开', '杠上花', '大吊车', '海底捞月'].concat(k === 'river' ? ['门清'] : []))
    }
    if (cmd === 'kong') {
      f.kong = value
      f.payer = k === 'battle' && value === '引杠' ? other.seat : 0
    }
    if (cmd === 'person') {
      if (f.type === 'PAIR') {
        const n = Number(value)
        if (field === 'from' && table.payers.some(p => p.seat === n)) {
          this.updateDraft(pairForm(table, n, f.seat === n ? 0 : f.seat, f.points))
        } else if (field === 'seat' && n !== f.from && table.players.some(p => p.seat === n && !p.empty)) {
          this.updateDraft(pairForm(table, f.from, n, f.points))
        }
        return
      }
      f[field] = Number(value)
      if (f.seat === f.payer) f.payer = table.players.find(p => !p.retired && p.seat !== f.seat).seat
      if (f.type === 'HU') {
        const rods = room.hands.kongs.filter(g => g.seat === f.seat)
        if (rods.length) remove(f, ['七对'])
        if (rods.some(g => g.kind !== '暗杠')) remove(f, ['门清'])
      }
    }
    if (cmd === 'count') {
      const item = this.data.counters.find(c => c.key === field)
      const n = Math.max(item.min, Math.min(item.max, item.value + Number(delta)))
      if (data.mRepeats[field]) f.repeat[field] = n
      else f[field] = n
      if (field === 'wild' && !n) remove(f, ['跑百搭'])
    }
    if (cmd === 'points') f.points = value
    if (cmd === 'sign') {
      const raw = String(f.changes[index])
      f.changes[index] = raw.startsWith('-') ? raw.slice(1) : '-' + raw.replace(/^\+/, '')
    }
    if (cmd === 'value') {
      if (f.type === 'PAIR') f.points = e.detail.value
      else f.changes[index] = e.detail.value
    }
    this.updateDraft(f)
    if (this.data.screen === 'catalog') this.refreshCatalog(f)
  },
  preKong() {
    this._savedHu = this.data.form
    const next = mj.draft(this._savedHu.seat, 'KONG')
    this.setData({ navTitle: '记杠' })
    this.updateDraft(next)
  },
  previewEntry() {
    if (this.data.preview.error) return device.tip(this.data.preview.error)
    const f = this.data.form
    this.setData({ screen: 'preview', navTitle: f.type === 'HU' ? '算番明细' : '确认记分' })
    this.resetScroll()
  },
  async submitEntry() {
    const { form, preview, room, table, screen, busy, unresolved } = this.data
    if (!room || !table || !form || !preview || preview.error || busy || unresolved) return
    if (screen !== 'preview' && !(screen === 'entry' && table.directScore)) return
    if (form.type === 'VECTOR' && !table.host) return
    if (form.type === 'PAIR' && !table.payers.some(p => p.seat === form.from)) return
    if (form.type !== 'PAIR' && this._entryVersion !== room.seq) {
      this.setData({ screen: 'table', navTitle: '牌桌记分' })
      return device.tip('牌桌有新记录，请重新核对')
    }
    let action = { ...form }
    if (action.type === 'PAIR') {
      action = { type: 'PAIR', seat: form.seat, points: Number(form.points) }
      if (room.local) action.from = form.from
      else if (form.from !== room.mySeat) action.proxySeat = form.from
    }
    if (action.type === 'VECTOR') action.changes = form.changes.map(Number)
    if (await this.send(action)) {
      if (this._savedHu && form.type === 'KONG' && this.data.room.state === 'PLAYING') {
        const saved = this._savedHu
        this._savedHu = null
        this._entryVersion = this.data.room.seq
        this.updateDraft(saved)
        this.setData({ screen: 'entry', navTitle: '记胡牌' })
      }
      device.vibrate()
    }
  }
}

module.exports = { actions, present, toggle, manualPreview }
