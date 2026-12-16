const account = require('../../lib/account')
const api = require('../../lib/online')
const device = require('../../lib/device')
const theme = require('../../lib/theme')
const share = require('../../lib/share')
const cups = require('../../lib/cup-store')
const access = require('../../lib/cup-access')
const ads = require('../../lib/ads')
const cupAds = require('../../lib/cup-ads')
const rules = require('../../lib/tournament')
const store = require('../../lib/store')

const projects = ['', 'EIGHT', 'SNOOKER']
const phases = ['', 'OPEN', 'LIVE', 'DONE']
const safeItem = item => {
  const c = rules.summary(item)
  return { id: c.id, title: c.title, project: c.project, local: !!c.local, phase: c.phase, when: c.when, city: c.city,
    venue: c.venue, published: c.published, race: c.race, finalRace: c.finalRace, statusText: c.statusText,
    count: c.count, cap: c.cap, status: c.status || '', gold: c.gold, nextLine: c.nextLine, opponent: c.opponent }
}
Page({
  data: { ...account.data, ...access.data, ...ads.data(), navTitle: '赛事中心', section: 'hall', mineTab: 0, panel: '',
    categories: ['我参加的', '我主办的', '草稿'], phases: ['全部', '报名中', '进行中', '已结束'],
    sports: ['全部项目', '中式八球', '斯诺克'], phase: 0, sport: 0, city: '', code: '', loading: false,
    hall: [], mine: [], drafts: [], queue: [], pendingCount: 0, next: null, more: false, mineMore: false, mineError: '', error: '' },
  ...account.actions, ...access.actions,
  ...cupAds.events,
  toggleTheme: theme.toggleTheme,
  onLoad() {
    this._list = []
    this._counter = 0
    this._mineVersion = 0
    this.setData({ ...device.header(), cities: [] })
  },
  onShow() {
    theme.refresh(this)
    this._visible = true
    const section = cups.section()
    if (section) this.setData({ section: section.name, mineTab: section.role })
    this.checkCupAccess()
  },
  onCupReady() {
    this.setData({ city: store.read('cup.city') || '' })
    cupAds.enter(this)
    return this.refresh()
  },
  clearPrivate() {
    this._counter++
    this._mineVersion++
    clearTimeout(this._timer)
    this._list = []
    this._ticket = null
    cupAds.reset(this)
    cups.badge(0)
    this.setData({ mine: [], hall: [], cities: [], drafts: [], queue: [], next: null, pendingCount: 0,
      panel: '', code: '', mineLoading: false, loading: false, more: false, mineMore: false, error: '', mineError: '' })
  },
  onHide() {
    this._visible = false
    this._cupEntry = null
    cupAds.pause(this)
    this._counter++
    this._mineVersion++
    clearTimeout(this._timer)
    this._list = []
    this._ticket = null
    this.setData({ mine: [], queue: [], next: null, pendingCount: 0, mineLoading: false, loading: false })
  },
  onUnload() { this._unloaded = true; this.onHide(); cupAds.leave() },
  onPullDownRefresh() { this.refresh().finally(() => wx.stopPullDownRefresh()) },
  refresh() {
    if (this.data.cupAccess !== 'open') return Promise.resolve()
    const jobs = [this.loadMine()]
    if (this.data.section === 'hall') jobs.push(this.loadHall())
    return Promise.all(jobs)
  },
  async loadHall(append = false) {
    if (this.data.cupAccess !== 'open') return
    cupAds.pause(this)
    const version = ++this._counter
    const { city, sport, phase, hall } = this.data
    const offset = append ? this._offset : 0
    this.setData({ loading: true, error: '' })
    try {
      const page = await api.discover('GET', '/discover/cups?city=' + encodeURIComponent(city) +
        '&game=' + projects[sport] + '&phase=' + phases[phase] + '&offset=' + offset)
      if (version !== this._counter) return
      this._offset = offset + page.length
      const items = new Map((append ? hall : []).concat(page.map(safeItem)).map(c => [c.id, c]))
      const rows = Array.from(items.values())
      if (hall[2] && (!rows[2] || rows[2].id !== hall[2].id)) cupAds.reset(this)
      this.setData({ hall: rows, more: page.length === 20 })
    } catch (err) {
      if (version === this._counter && !this.lostCupAccess(err)) this.setData({ error: err.message })
    } finally {
      if (version === this._counter) this.setData({ loading: false }, () => cupAds.observe(this, 'cupHall'))
    }
  },
  renderMine() {
    if (this.data.cupAccess !== 'open') return
    const tab = this.data.mineTab
    const rows = tab === 0 ? this._list.filter(c => c.me && c.status !== 'OUT') :
      tab === 1 ? cups.history().concat(this._list.filter(c => c.owner)) : []
    const queue = this._list.filter(c => c.pending).sort((a, b) => a.confirmUntil - b.confirmUntil)
    const next = this._list.find(c => c.next)
    this.setData({ queue, next: next ? safeItem(next) : null, mine: rows.map(safeItem),
      drafts: tab === 2 ? cups.drafts().map(({ id, config }) => ({ id, title: config.title, day: config.day, city: config.city })) : [] },
      () => cupAds.observe(this, 'cupHall'))
  },
  async loadMine(append = false) {
    if (this.data.cupAccess !== 'open') return
    cupAds.pause(this)
    const version = ++this._mineVersion
    clearTimeout(this._timer)
    this.setData({ mineLoading: true, mineError: '' })
    try {
      const offset = append ? this._mineOffset : 0
      const res = await api.call('GET', '/cups/mine?offset=' + offset)
      if (version !== this._mineVersion) return
      this._mineOffset = offset + res.items.length
      const rows = (append ? this._list : []).concat(res.items.map(c => rules.summary(c, res.now)))
      this._list = Array.from(new Map(rows.map(c => [c.id, c])).values())
      this.setData({ pendingCount: res.pending, mineMore: res.items.length === 50 })
      cups.badge(res.pending)
    } catch (err) {
      if (version === this._mineVersion && !this.lostCupAccess(err)) this.setData({ mineError: err.message })
    } finally {
      if (version === this._mineVersion) {
        this.setData({ mineLoading: false })
        this.renderMine()
        if (this._visible && api.ready() && !this.data.mineMore && this._mineOffset <= 50) {
          this._timer = setTimeout(() => this.loadMine(), 30000)
        }
      }
    }
  },
  enter(e) {
    if (this.data.cupAccess !== 'open') return
    const section = e.currentTarget.dataset.section
    if (section !== this.data.section) cupAds.reset(this)
    this.setData({ section, mineTab: 0 })
    if (section === 'hall') this.loadHall()
    else this.renderMine()
  },
  role(e) { this.setData({ mineTab: Number(e.currentTarget.dataset.index) }); this.renderMine() },
  filter(e) {
    cupAds.reset(this)
    const { field, index } = e.currentTarget.dataset
    this.setData({ [field]: Number(index == null ? e.detail.value : index), hall: [], more: false })
    this.loadHall()
  },
  setCity(e) {
    cupAds.reset(this)
    const city = rules.cityName(e.currentTarget.dataset.city != null ? e.currentTarget.dataset.city :
      Array.isArray(e.detail && e.detail.value) ? e.detail.value : this.data.query)
    store.write('cup.city', city)
    this.setData({ city, panel: '', hall: [], more: false })
    this.loadHall()
  },
  reset() {
    cupAds.reset(this)
    store.write('cup.city', '')
    this.setData({ phase: 0, sport: 0, city: '', query: '', panel: '', hall: [], more: false })
    this.loadHall()
  },
  more() { if (!this.data.loading) this.loadHall(true) },
  moreMine() { if (!this.data.mineLoading) this.loadMine(true) },
  open(e) { if (this.data.cupAccess === 'open') cups.open(e.currentTarget.dataset) },
  sheet(e) {
    if (this.data.cupAccess !== 'open') return
    cupAds.pause(this)
    this.setData({ panel: e.currentTarget.dataset.panel || '', code: '', query: this.data.city })
    const entry = this._cupEntry
    if (this.data.panel === 'city') api.discover('GET', '/discover/cities').then(cities => {
      if (entry === this._cupEntry && this._visible && this.data.panel === 'city') this.setData({ cities })
    }).catch(err => { if (entry === this._cupEntry) this.lostCupAccess(err) })
  },
  close() { this.setData({ panel: '' }, () => cupAds.observe(this, 'cupHall')) },
  input(e) { this.setData({ [e.currentTarget.dataset.field]: e.detail.value }) },
  byNumber() {
    if (this.data.cupAccess !== 'open') return
    if (!/^\d{6}$/.test(this.data.code)) return device.tip('请输入六位赛事号')
    this.close()
    wx.navigateTo({ url: cups.route + '?code=' + this.data.code })
  },
  scan() {
    if (this.data.cupAccess !== 'open') return
    if (!wx.scanCode) return device.tip('当前无法扫码，请输入赛事号')
    wx.scanCode({ scanType: ['qrCode', 'wxCode'], success: data => {
      const token = cups.scanValue(data)
      if (!token) return device.tip('请扫描桌麻牌赛事码')
      wx.navigateTo({ url: cups.route + '?scene=' + token })
    }, fail: err => { if (!/cancel/i.test(err.errMsg || '')) device.tip('请检查相机权限或输入赛事号') } })
  },
  create(e) {
    if (this.data.cupAccess !== 'open') return
    this.close()
    const { mode, id } = e.currentTarget.dataset
    wx.navigateTo({ url: cups.route + '?mode=' + mode + (id ? '&draft=' + encodeURIComponent(id) : '') })
  },
  dropDraft(e) {
    if (this.data.cupAccess !== 'open') return
    const id = e.currentTarget.dataset.id
    device.confirm('删除本机草稿？', '其他草稿会保留。删除后无法恢复。', '删除', () => { cups.dropDraft(id); this.renderMine() })
  },
  reply(e) {
    const { id, yes } = e.currentTarget.dataset
    const cup = this.data.queue.find(c => c.id === id)
    if (!cup || this.data.replying) return
    const send = async () => {
      this.setData({ replying: id })
      try {
        await cups.write(this, id, { type: 'REPLY', yes, until: String(cup.confirmUntil) })
        device.tip(yes ? '已确认参赛' : '已退出赛事')
      } catch (err) { if (!this.lostCupAccess(err)) device.tip(err.message) }
      finally {
        this.setData({ replying: '' })
        if (this._visible) this.loadMine()
      }
    }
    if (yes) return send()
    device.confirm('确认无法参加？', '将退出本场赛事并把名额让给候补选手。', '退出赛事', send)
  },
  onShareAppMessage() { return { ...share.card(), title: '桌麻牌记分工具｜找比赛、办比赛、看对阵', path: cups.tab } }
})
