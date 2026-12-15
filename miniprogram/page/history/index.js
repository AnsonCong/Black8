const device = require('../../lib/device')
const ads = require('../../lib/ads')
const store = require('../../lib/store')
const game = require('../../lib/game')
const share = require('../../lib/share')
const results = require('../../lib/results')
const theme = require('../../lib/theme')
const local = require('../../lib/local-room')
const api = require('../../lib/online')
const account = require('../../lib/account')
const variants = require('../../lib/variants')

const PAGE_SIZE = 8

Page({
  data: {
    ...account.data, source: 'pool', reports: [], cloudMore: false, historyError: '', busy: false,
    ...ads.data('history'), filters: results.filters, filter: 'all',
    stats: results.overview([]), rows: [], active: [], more: false, limit: store.HISTORY_LIMIT
  },
  ...ads.events,
  ...account.actions,
  toggleTheme: theme.toggleTheme,
  onLoad() {
    this.setData(device.header())
  },
  onShow() {
    theme.refresh(this)
    const rotation = store.read('rotation')
    this.setData({ hasRotation: !!(rotation && (rotation.active || (rotation.history && rotation.history.length))) })
    this.refresh(this.data.filter, PAGE_SIZE)
    if (this.data.source === 'local') this.showLocal()
    if (this.data.source === 'cloud') {
      this.setData({ reports: [], cloudMore: false })
      if (this.data.accountPanel) return
      if (api.ready()) this.loadCloud()
      else this.setData({ source: 'pool' })
    }
  },
  onHide() {
    this._version = (this._version || 0) + 1
    this.setData({ busy: false, reports: [] })
  },
  onUnload() { this._unloaded = true },
  selectSource(e) {
    const source = e.currentTarget.dataset.value
    if (source === 'cloud' && this.data.source !== 'cloud') this._localSource = this.data.source
    this._version = (this._version || 0) + 1
    this.setData({ source, reports: [], cloudMore: false, busy: false, historyError: '' })
    if (source === 'local') this.showLocal()
    if (source === 'cloud') this.requirePlayer(() => this.loadCloud())
  },
  onLoginDismissed() {
    if (this.data.source !== 'cloud') return
    const source = this._localSource === 'local' ? 'local' : 'pool'
    this.setData({ source, historyError: '' })
    if (source === 'local') this.showLocal()
  },
  showLocal() {
    const reports = local.history().map(item => ({ ...item, date: variants.date(item.closedAt) }))
    this.setData({ reports, draft: !!local.current() })
  },
  async loadCloud(append = false) {
    if (this.data.busy) return
    const version = this._version = (this._version || 0) + 1
    const current = append ? this.data.reports : []
    this.setData({ busy: true, historyError: '' })
    try {
      const path = current.length ? '/history?before=' + current[current.length - 1].roomId : '/history'
      const items = await api.call('GET', path)
      if (version !== this._version) return
      this.setData({ reports: current.concat(items.map(item => ({
        roomId: item.roomId, title: variants.title(item), date: variants.date(item.closedAt),
        text: item.nickname + ' · ' + item.mySeat + ' 号 · ' + variants.score(item.score)
      }))), cloudMore: items.length === 30, legacy: !api.supportsErasure() })
    } catch (err) {
      if (version === this._version) this.setData({ historyError: err.message })
    } finally { if (version === this._version) this.setData({ busy: false }) }
  },
  moreCloud() { this.loadCloud(true) },
  rotation() { wx.navigateTo({ url: '/page/rotation/index?view=history' }) },
  openReport(e) {
    const id = e.currentTarget.dataset.id
    const view = id ? 'report&id=' + encodeURIComponent(id) : 'resume'
    wx.navigateTo({ url: '/page/room/index?view=' + view + '&online=' + (this.data.source === 'cloud' ? 1 : 0) })
  },
  removeReport(e) {
    const online = this.data.source === 'cloud'
    const id = e.currentTarget.dataset.id
    device.confirm(online ? '从我的战绩隐藏？' : '删除本机战报？',
      online ? '只从你的列表隐藏。同桌仍可看见当场昵称和比分。要清除关联，请到「我的 → 隐私与数据」。' : '删除后无法恢复。', online ? '隐藏' : '删除', async () => {
        try {
          if (online) await api.call('DELETE', '/history/' + id)
          else local.remove(id)
          this.setData({ reports: this.data.reports.filter(m => m.roomId !== id) })
        } catch (err) { device.tip(err.message) }
      })
  },
  refresh(filter, size) {
    const all = store.history()
    const records = all.filter(item => filter === 'all' || item.mode === filter)
    const active = []
    Object.keys(game.MODES).forEach(mode => {
      const match = store.current(mode)
      if (match.started === null && !match.count) return
      active.push({
        mode, title: game.MODES[mode].title, names: match.config.names.join(' · '),
        scores: match.board.scores.join(' : '), done: game.isOver(match)
      })
    })
    this.setData({
      stats: results.overview(all), filter, active,
      rows: records.slice(0, size).map(results.summary), more: records.length > size
    })
  },
  changeFilter(e) {
    this.refresh(e.currentTarget.dataset.code, PAGE_SIZE)
  },
  loadMore() {
    this.refresh(this.data.filter, this.data.rows.length + PAGE_SIZE)
  },
  resume(e) {
    wx.navigateTo({ url: game.MODES[e.currentTarget.dataset.mode].path })
  },
  viewResult(e) {
    wx.navigateTo({ url: '/page/result/index?id=' + e.currentTarget.dataset.id })
  },
  clearAll() {
    device.confirm('清空本机单项桌球战绩？', '只删除八球、九球和斯诺克的已结算记录，无法恢复。轮台、牌桌与联机战绩会保留。', '清空', () => {
      store.write('history', [])
      this.refresh('all', PAGE_SIZE)
    })
  },
  onShareAppMessage() { return share.card() },
  onShareTimeline() { return share.timeline() }
})
