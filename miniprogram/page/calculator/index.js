const ads = require('../../lib/ads')
const device = require('../../lib/device')
const theme = require('../../lib/theme')
const share = require('../../lib/share')
const mj = require('../../lib/mahjong')
const rules = require('../../lib/mahjong-data')
const variants = require('../../lib/variants')
const view = require('../../lib/room-view')
const entry = require('../../lib/hand-page')
const rulePage = require('../../lib/rules-page')
const { storedVariant } = require('../../lib/room-setup')

const types = ['qiao', 'qing', 'bai', 'battle', 'river', 'mcr']
const baseOptions = [1, 2, 5, 10]
const caps = [3, 4, 5, 0]
const seats = ['东家', '南家', '西家', '北家'].map((nickname, i) => ({ seat: i + 1, nickname, score: 0 }))

// Only allow the four public rule choices. Shared links never populate a hand or seat.
function sharedOptions(q) {
  if (baseOptions.map(String).includes(q.base) && caps.map(String).includes(q.cap) &&
      ['base', 'fan'].includes(q.draw) && ['0', '1'].includes(q.closed)) {
    return { base: Number(q.base), cap: Number(q.cap), draw: q.draw, closed: q.closed === '1' }
  }
}

// Use only input facts and the same local calculation as a live room. No room creation,
// login, writes to the match store, saved hands or network submission.
function draft(id, options) {
  const form = mj.draft(1)
  if (id === 'qiao') form.flags.push('已敲听')
  const room = { ...variants.setup('MAHJONG', id, false), local: true, mySeat: 1, hostSeat: 1,
    seats, events: [], hands: mj.empty(), handNo: 1, createdAt: Date.now() }
  if (options) room.options = options
  return { room, form }
}

Page({
  data: {
    ...ads.data('calculator'), adBackground: false, calculator: true, backButton: true, screen: 'entry',
    navTitle: '麻将随手算', types: types.map(id => ({ id, name: rules.meta[id].full })),
    variants: rules.groups.map(g => ({ ...g, key: g.ids[0] })), scrollTop: 0,
    baseOptions, caps,
    tiers: [0, 88, 64, 48, 32, 24, 16, 12, 8, 6, 4, 2, 1],
    query: '', tier: 0, catalog: [], rule: null, table: null, room: null, form: null
  },
  ...ads.events,
  ...rulePage.actions,
  changeEntry: entry.actions.changeEntry,
  toggleTheme: theme.toggleTheme,
  onLoad(query = {}) {
    this._drafts = {}
    this.setData(device.header())
    if (types.includes(query.variant)) {
      const { room, form } = draft(query.variant, query.variant === 'battle' ? sharedOptions(query) : undefined)
      return this.apply(room, form)
    }
    const saved = storedVariant()
    this.switchTo(types.includes(saved) ? saved : 'qiao')
  },
  onShow() { theme.refresh(this); this.setData({ adBackground: false }) },
  onHide() { this.setData({ adBackground: true }) },
  onShareAppMessage(e) {
    const card = share.card('calculator')
    if (!e || e.from !== 'button' || this.data.screen !== 'preview' ||
        !e.target || !e.target.dataset || e.target.dataset.kind !== 'rules') return card
    const { variant, options } = this.data.room
    card.title = rules.meta[variant].full + '怎么算？用这套规则试一手'
    card.path += '?variant=' + variant
    if (variant === 'battle') {
      card.path += '&base=' + options.base + '&cap=' + options.cap + '&draw=' + options.draw + '&closed=' + Number(options.closed)
    }
    return card
  },
  onShareTimeline() { return share.timeline('calculator') },
  scrolled(e) { this._scrollTop = e.detail.scrollTop },
  resetScroll(to = 0) {
    this.setData({ scrollTop: this._scrollTop || 0 }, () => this.setData({ scrollTop: to }))
    this._scrollTop = to
  },
  switchTo(id) {
    if (!types.includes(id)) return
    const { room, form } = this._drafts[id] || draft(id)
    this.apply(room, form)
  },
  choose(e) { this.switchTo(e.currentTarget.dataset.id) },
  apply(room, form) {
    const table = view.table(room)
    const summary = entry.present(room, table, form)
    const kongList = table.players.map(p => {
      const rods = room.hands.kongs.filter(k => k.seat === p.seat)
      const concealed = rods.filter(k => k.kind === '暗杠').length
      return { seat: p.seat, name: p.nickname, hidden: concealed, open: rods.length - concealed,
        count: rods.length, retired: p.retired }
    })
    this._drafts[room.variant] = { room, form }
    this.setData({ room, table, setup: { options: room.options }, kongList, ...summary })
  },
  updateDraft(form) { this.apply(this.data.room, form) },
  adjust(e) {
    const { field, value } = e.currentTarget.dataset
    const { room, form } = this.data
    if (room.variant !== 'battle') return
    const next = field === 'closed' ? value === 'yes' : value
    this.apply({ ...room, options: { ...room.options, [field]: next } }, form)
  },
  retire(e) {
    const { room, form } = this.data
    const { seat } = e.currentTarget.dataset
    if (room.variant !== 'battle' || seat === form.seat) return
    const won = room.hands.won.slice()
    if (won.includes(seat)) won.splice(won.indexOf(seat), 1)
    else if (won.length < 2) won.push(seat)
    else return device.tip('至少要有两家在场')
    const payer = won.includes(form.payer) ? seats.find(p => !won.includes(p.seat) && p.seat !== form.seat).seat : form.payer
    this.apply({ ...room, hands: { ...room.hands, won } }, { ...form, payer })
  },
  kong(e) {
    const { seat, kind, delta } = e.currentTarget.dataset
    const { room, form } = this.data
    const kongs = room.hands.kongs.slice()
    if (delta > 0) {
      if (kongs.filter(k => k.seat === seat).length >= 4) return
      kongs.push({ seat, kind })
    } else {
      const index = kongs.findIndex(k => k.seat === seat && k.kind === kind)
      if (index < 0) return
      kongs.splice(index, 1)
    }
    const own = kongs.filter(k => k.seat === form.seat)
    const flags = form.flags.filter(n => !(n === '门清' && own.some(k => k.kind !== '暗杠')) && !(n === '七对' && own.length))
    this.apply({ ...room, hands: { ...room.hands, kongs } }, { ...form, flags })
  },
  more(screen, navTitle) {
    this._entryPos = this._scrollTop || 0
    this.setData({ screen, navTitle, seenResult: this.data.seenResult || screen === 'preview' })
    this.resetScroll()
  },
  preKong() { this.more('conditions', '在场与杠牌') },
  details() { if (!this.data.preview.error) this.more('preview', '算番明细') },
  clear() {
    const { variant, options } = this.data.room
    delete this._drafts[variant]
    const fresh = draft(variant, options)
    this.apply(fresh.room, fresh.form)
    this._entryPos = 0
    this.showEntry()
  },
  showEntry() {
    this.setData({ screen: 'entry', navTitle: '麻将随手算', picking: false })
    this.resetScroll(this._entryPos)
  },
  back() {
    if (this.data.screen === 'entry') return device.back()
    if (this.data.screen !== 'rules') return this.showEntry()
    const { screen, navTitle, pos } = this._beforeRules
    this.setData({ screen, navTitle, picking: screen === 'catalog' })
    if (screen === 'catalog') {
      this.setData(this._catalogBackup)
      this.refreshCatalog(this.data.form)
    }
    this.resetScroll(pos)
  }
})
