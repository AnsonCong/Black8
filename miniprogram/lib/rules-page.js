const view = require('./room-view')
const data = require('./mahjong-data')
const { defaults } = require('./variants')

const actions = {
  openRules(event) {
    const { room, form, setup, screen, navTitle } = this.data
    const variant = (event && event.currentTarget.dataset.variant) || (room ? room.variant : setup.variant)
    if (screen !== 'rules') {
      this._beforeRules = { screen, navTitle, pos: this._scrollTop || 0 }
      if (screen === 'catalog') this._catalogBackup = { query: this.data.query, tier: this.data.tier }
    }
    const o = room ? room.options : setup.variant === variant ? setup.options : defaults()
    const rule = view.rules(variant, o, room)
    this.setData({
      rule, screen: 'rules', ruleTab: 0, navTitle: '本桌规则', query: '', tier: 0, catalog: rule.list,
      canSwitchRule: !room, canSetRule: !room && !this._standaloneRules,
      picking: false
    })
    this.resetScroll()
  },
  setRuleTab(e) {
    this.setData({ ruleTab: Number(e.currentTarget.dataset.index), query: '', tier: 0, catalog: this.data.rule.list })
    this.resetScroll()
  },
  useRule() {
    const id = this.data.rule.variant
    this.back()
    this.selectVariant(id)
  },
  copyRef() {
    if (this.data.rule.url) wx.setClipboardData({ data: this.data.rule.url })
  },
  showCatalog() {
    this._entryPos = this._scrollTop || 0
    this.setData({ screen: 'catalog', navTitle: '选择番种', query: '', tier: 0, picking: true })
    this.refreshCatalog(this.data.form)
    this.resetScroll()
  },
  refreshCatalog(form) {
    const { query, tier, rule, screen } = this.data
    const picking = screen === 'catalog'
    const list = picking ? data.guide.mcr.map(([name, value, text]) => ({
      name, value, text,
      selected: form.flags.includes(name) || (name === '自摸' && !form.payer) || (name === '花牌' && form.flowers > 0),
      disabled: ['花牌', '自摸'].concat(form.payer ? data.mMode.draw : data.mMode.shoot).includes(name)
    })) : rule.list
    this.setData({ catalog: view.filter(list, query, tier) })
  },
  filterCatalog(e) {
    if (e.currentTarget.dataset.tier !== undefined) this.setData({ tier: Number(e.currentTarget.dataset.tier) })
    else this.setData({ query: e.detail.value })
    this.refreshCatalog(this.data.form)
  },
  explain(e) {
    const { line } = e.currentTarget.dataset
    const { room, setup, screen, rule } = this.data
    const source = room || setup
    const current = screen === 'rules' ? rule : view.rules(source.variant, source.options, room)
    const name = line.split(/ × | \+|按本桌|已由|每家/)[0].replace('自摸加底', '自摸')
    const item = name && current.list.find(x => x.name === name)
    const note = item ? item.value + '。' + item.text : current.pay
    wx.showModal({ title: item ? item.name : '本桌算法', content: line + '\n\n' + note, showCancel: false })
  }
}
module.exports = { actions }
