const account = require('./account')
const api = require('./online')
const records = require('./records')
const theme = require('./theme')
const share = require('./share')
const device = require('./device')
const cups = require('./cup-store')
const stats = require('./insights')

const data = { ...account.data, signedIn: false, loading: false, error: '', records: [], more: false, hasRecords: false,
  categories: stats.categories, scenes: stats.scenes, periods: stats.periods, category: 'all', scope: 'all' }
const actions = {
  ...account.actions, toggleTheme: theme.toggleTheme, back: device.back,
  onShow() {
    require('./cup-ads').leave()
    this._visible = true
    theme.refresh(this)
    if (this.data.accountPanel) return
    this.setData({ signedIn: api.ready() })
    if (api.ready()) this.load()
    else this.wipe()
  },
  wipe() {
    this._load = null
    this._rows = []
    this._analysis = null
    this._results = []
    if (!api.ready()) this.resetSelection()
    this.setData({ records: [], loading: false, hasRecords: false, overview: null, details: null,
      more: false, signedIn: api.ready(), error: '', expanded: '', panel: '', method: false })
  },
  resetSelection() {
    this._drill = this._spec = null
    this._query = {}
    this.setData({ category: 'all', scope: 'all', game: '', records: [], details: null, overview: null,
      navTitle: this.data.backButton ? '个人数据中心' : '我的战绩' })
  },
  onHide() { this._visible = false; this.wipe() },
  onUnload() { this._unloaded = true; this._load = null; this._visible = false },
  onPullDownRefresh() {
    if (!api.ready()) return wx.stopPullDownRefresh()
    this.load().finally(() => wx.stopPullDownRefresh())
  },
  signIn() { this.requirePlayer(() => this.load()) },
  async load() {
    if (!api.ready() || this.data.accountPanel || !this._visible) return
    const request = this._load = {}
    const alive = () => this._visible && !this._unloaded && this._load === request
    this.setData({ error: '', signedIn: true, loading: true })
    try {
      const { accountScope } = await api.login()
      if (!alive()) return
      if (this._scope && accountScope !== this._scope) this.resetSelection()
      this._scope = accountScope
      const response = await records.read(accountScope, alive)
      if (!response || !alive()) return
      this._rows = response.items
      this._now = response.now || Date.now()
      this.setData({ hasRecords: !!this._rows.length })
      this.redraw()
    } catch (err) {
      if (alive()) {
        if (!api.ready() || ['ACCOUNT', 'CONSENT', 'ACCOUNT_GONE'].includes(err.code)) this.wipe()
        this.setData({ error: err.message, signedIn: api.ready() })
      }
    } finally { if (alive()) this.setData({ loading: false }) }
  },
  open(e) {
    const row = this._rows.find(r => r.id === e.currentTarget.dataset.id)
    if (row) records.open(row)
  },
  showItem(e) {
    const row = this._rows.find(r => r.id === e.currentTarget.dataset.id)
    if (row && row.kind === 'CUP') this.expand(e)
    else if (row) records.open(row)
  },
  local() { wx.navigateTo({ url: '/page/device/index' }) },
  showRecords(items, count = 10) {
    this._results = items
    this.setData({ records: items.slice(0, count).map(stats.card).filter(Boolean), more: items.length > count })
  },
  seeMore() { this.showRecords(this._results, this.data.records.length + 10) },
  expand(e) {
    const id = e.currentTarget.dataset.id
    this.setData({ expanded: this.data.expanded === id ? '' : id })
  },
  hideReport(e) {
    const id = e.currentTarget.dataset.id
    const record = this._rows.find(r => r.id === id)
    if (!record || this.data.loading) return
    device.confirm('从我的战绩隐藏？', '将从个人分析中移除。其他人仍可查看当场记录。要清除关联，请到「我的 → 隐私与数据」。',
      '隐藏', async () => {
        try {
          if (record.kind === 'CUP') await cups.write(this, id, { type: 'HIDE', revision: record.revision })
          else await api.call('DELETE', '/history/' + id, undefined, undefined, this._scope)
          this._rows = this._rows.filter(r => r.id !== id)
          this.setData({ hasRecords: !!this._rows.length })
          this.redraw()
        } catch (err) { device.tip(err.message); this.load() }
      })
  },
  onShareAppMessage() { return share.card() }
}
module.exports = { data, actions }
