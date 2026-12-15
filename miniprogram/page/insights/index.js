const page = require('../../lib/record-page')
const device = require('../../lib/device')
const stats = require('../../lib/insights')

Page({
  data: { ...page.data, navTitle: '个人数据中心', backButton: true,
    overview: null, details: null, allPeers: false, method: false, scopeIndex: 0 },
  ...page.actions,
  onLoad(query = {}) {
    this._query = query
    this._rows = []
    this.setData(device.header())
  },
  redraw() {
    const items = this._rows
    if (!this._spec) this._spec = stats.initial(items, this._query)
    this._analysis = stats.analyze(items, this._spec, this._now)
    const view = this._analysis.view
    if (this._drill && this._drill.key && !['last', 'cup', 'day', 'tournaments', 'early', 'finals'].includes(this._drill.key)
        && !view.peers.some(p => p.key === this._drill.key)) this._drill = null
    this.setData({ overview: view, category: view.category, scope: view.scope,
      navTitle: '个人数据中心',
      scopeIndex: stats.scenes.findIndex(s => s.key === view.scope), details: null, method: false, allPeers: false })
    if (this._drill) this.showDrill(this._drill)
  },
  select(e) {
    const { field, key } = e.currentTarget.dataset
    const index = Number(key == null ? e.detail.value : key)
    const spec = this._spec
    if (field === 'category') {
      const next = stats.initial(this._rows, { category: key })
      this._spec = { ...next, period: spec.period }
    } else if (field === 'game') {
      const option = this.data.overview.games[index]
      spec.key = option.key
      if (option.game === 'NINE') spec.scope = 'all'
      spec.metric = 0
    } else if (field === 'scope') {
      spec.scope = stats.scenes[index].key
      spec.metric = 0
    } else spec[field] = index
    this._drill = null
    this.redraw()
  },
  morePeers() { this.setData({ allPeers: !this.data.allPeers }) },
  method() { this.setData({ method: !this.data.method }) },
  drill(e) {
    this.showDrill(e.currentTarget.dataset)
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  showDrill(request) {
    const { rows, tournaments } = this._analysis
    const games = stats.drill(rows, request.key)
    const ids = new Set(games.map(r => r.id))
    const items = request.key === 'tournaments' ? tournaments : this._rows.filter(r => ids.has(r.id))
    const t = stats.summary(games)
    this._drill = request
    this.setData({ navTitle: '关联战绩', expanded: '', details: { title: request.title || '全部交手',
      count: items.length, total: t.count, rate: t.rate, wins: t.wins, losses: t.losses, points: t.points } })
    this.showRecords(items)
  },
  back() {
    if (this.data.method) return this.method()
    if (!this.data.details) return device.back()
    this._drill = null
    this.setData({ navTitle: '个人数据中心', details: null, expanded: '', records: [] })
  }
})
