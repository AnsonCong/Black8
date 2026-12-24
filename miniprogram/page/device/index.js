const device = require('../../lib/device')
const ads = require('../../lib/ads')
const store = require('../../lib/store')
const game = require('../../lib/game')
const share = require('../../lib/share')
const results = require('../../lib/results')
const theme = require('../../lib/theme')
const local = require('../../lib/local-room')
const cups = require('../../lib/cup-store')
const access = require('../../lib/cup-access')
const account = require('../../lib/account')
const variants = require('../../lib/variants')

const PAGE_SIZE = 8

Page({
  data: {
    ...account.data, ...access.data, backButton: true, source: 'pool', reports: [], cups: [],
    ...ads.data('history'), filters: results.filters, filter: 'all',
    stats: results.overview([]), rows: [], active: [], more: false, limit: store.HISTORY_LIMIT
  },
  ...ads.events, ...account.actions, ...access.actions,
  back: device.back,
  toggleTheme: theme.toggleTheme,
  onLoad() {
    this.setData(device.header())
  },
  onShow() {
    this._visible = true
    theme.refresh(this)
    const rotation = store.read('rotation')
    this.setData({ hasRotation: !!(rotation && (rotation.active || (rotation.history && rotation.history.length))) })
    this.refresh(this.data.filter, PAGE_SIZE)
    this.showLocal()
    if (this.data.source === 'quick') this.checkCupAccess()
  },
  onHide() { this._visible = false; this._cupEntry = null },
  onUnload() { this._unloaded = true; this.onHide() },
  clearPrivate() { this.setData({ cups: [] }) },
  onCupReady() {
    this.setData({ cups: cups.history().map(c => ({ id: c.id, title: c.title, count: c.count, phase: c.phase,
      date: variants.date(c.closedAt || c.createdAt), game: variants.title(c) })) })
  },
  selectSource(e) {
    const source = e.currentTarget.dataset.value
    this.setData({ source })
    if (source === 'quick') this.checkCupAccess()
    else this._cupEntry = null
  },
  openCup(e) {
    if (this.data.cupAccess === 'open') cups.open({ id: e.currentTarget.dataset.id, local: true })
  },
  showLocal() {
    const reports = local.history().map(item => ({ ...item, date: variants.date(item.closedAt) }))
    const old = local.archived()
    if (old) reports.unshift({
      roomId: old.roomId, title: variants.title(old) + ' · 未结束',
      date: variants.date(old.createdAt), text: '旧版存档，可查看比分和明细'
    })
    this.setData({ reports, draft: !!local.current() })
  },
  rotation() { wx.navigateTo({ url: '/page/rotation/index?view=history' }) },
  openReport(e) {
    const id = e.currentTarget.dataset.id
    const view = id ? 'report&id=' + encodeURIComponent(id) : 'resume&game=GENERIC'
    wx.navigateTo({ url: '/page/room/index?view=' + view + '&online=0' })
  },
  removeReport(e) {
    const id = e.currentTarget.dataset.id
    device.confirm('删除本机战报？', '删除后无法恢复。', '删除', () => {
      try { local.remove(id); this.showLocal() } catch (err) { device.tip(err.message) }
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
