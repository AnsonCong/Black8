const device = require('../../lib/device')
const ads = require('../../lib/ads')
const store = require('../../lib/store')
const game = require('../../lib/game')
const results = require('../../lib/results')
const theme = require('../../lib/theme')

const PAGE_SIZE = 8

Page({
  data: {
    ...ads.data('history'), filters: results.filters, filter: 'all',
    stats: results.overview([]), rows: [], active: [], more: false, limit: store.HISTORY_LIMIT
  },
  ...ads.events,
  toggleTheme: theme.toggleTheme,
  onLoad() {
    this.setData(device.header())
  },
  onShow() {
    theme.refresh(this)
    this.refresh(this.data.filter, PAGE_SIZE)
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
    wx.switchTab({ url: game.MODES[e.currentTarget.dataset.mode].path })
  },
  viewResult(e) {
    wx.navigateTo({ url: '/page/result/index?id=' + e.currentTarget.dataset.id })
  },
  clearAll() {
    device.confirm('清空全部战绩？', '将删除所有玩法的已结算记录，无法恢复。进行中的对局会保留。', '清空', () => {
      store.write('history', [])
      this.refresh('all', PAGE_SIZE)
    })
  },
  onShareAppMessage() {
    return { title: 'Black8 · 球友聚会，随手记分', path: game.MODES.eight.path, imageUrl: '/assets/share.jpg' }
  },
  onShareTimeline() {
    return { title: 'Black8 · 球友聚会，随手记分', imageUrl: '/assets/balls/8.png' }
  }
})
