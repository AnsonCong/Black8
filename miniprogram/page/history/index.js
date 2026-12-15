const device = require('../../lib/device')
const ads = require('../../lib/ads')
const page = require('../../lib/record-page')
const stats = require('../../lib/insights')
const { labels } = require('../../lib/variants')

Page({
  data: { ...page.data, ...ads.data('history'), navTitle: '我的战绩', game: '', poolIndex: 0,
    categories: [{ key: 'all', text: '全部' }, ...stats.categories], pool: [], overview: null },
  ...ads.events,
  ...page.actions,
  onLoad() { this._rows = []; this.setData(device.header()) },
  redraw() {
    const { category, scope, game } = this.data
    const games = ['', 'EIGHT', 'SNOOKER']
    if (scope !== 'cup') games.push('NINE')
    const selected = games.includes(game) ? game : ''
    const items = stats.filter(this._rows, category, scope, selected)
    const pool = games.map(id => ({ id, text: labels[id] || '全部桌球' }))
    const spec = stats.initial(this._rows, { category, scope, game: selected })
    const { view } = stats.analyze(items, spec, this._now)
    this.setData({ overview: items.length ? view : null, pool, poolIndex: games.indexOf(selected),
      game: selected, expanded: '', total: items.length })
    this.showRecords(items)
  },
  filterTab(e) {
    const { field, key } = e.currentTarget.dataset
    this.setData(field === 'category' ? { category: key, scope: 'all', game: '' } : { scope: key })
    this.redraw()
  },
  poolChoice(e) {
    this.setData({ game: this.data.pool[Number(e.detail.value)].id })
    this.redraw()
  },
  analyze() {
    const { category, scope, game } = this.data
    wx.navigateTo({ url: '/page/insights/index?category=' + category + '&scope=' + scope + '&game=' + game })
  }
})
