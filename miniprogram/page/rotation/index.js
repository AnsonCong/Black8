const ads = require('../../lib/ads')
const scoreAd = require('../../lib/score-ad')
const rotation = require('../../lib/rotation')
const store = require('../../lib/store')
const theme = require('../../lib/theme')
const device = require('../../lib/device')
const share = require('../../lib/share')
const { date } = require('../../lib/variants')

const key = 'rotation'
const historyLimit = 20
const take = 12
function initialNames() {
  return Array.from({ length: 8 }, (_, i) => ({
    id: i, text: '', hint: rotation.defaultName(i)
  }))
}

Page({
  data: {
    ...ads.data('rotation'), backButton: true, navTitle: '球房轮台', screen: 'setup',
    sizes: rotation.sizeOptions, caps: rotation.limits, labels: initialNames(), size: 4,
    limit: 0, shuffled: false, pair: [], waiting: [], ranking: [], rounds: [], count: 0,
    history: [], spaceForAd: false, adBackground: false, ready: false, started: true
  },
  ...ads.events,
  toggleTheme: theme.toggleTheme,
  onLoad(query = {}) {
    this.setData(device.header())
    this._lastTap = -Infinity
    const saved = store.read(key) || {}
    this._history = (Array.isArray(saved.history) ? saved.history : []).filter(m =>
      m && Number.isFinite(m.ended) && rotation.standings(m)).slice(0, historyLimit)
    if (rotation.standings(saved.active)) this._active = saved.active
    this.refreshHistory()
    if (query.view === 'history' && this._history.length) this.history()
    else if (this._active) this.present(this._active, 'play')
    else if (rotation.sizeOptions.map(String).includes(query.size) && rotation.limits.map(String).includes(query.limit)) {
      this.setData({ size: Number(query.size), limit: Number(query.limit) })
    }
  },
  onShow() {
    this.visible = true
    this.setData({ adBackground: false })
    theme.refresh(this)
    if (this.data.screen === 'play') scoreAd.measure(this)
  },
  onReady() { if (this.data.screen === 'play') scoreAd.measure(this) },
  onResize() { if (this.data.screen === 'play') scoreAd.measure(this) },
  onHide() {
    this.visible = false
    this._adStamp = (this._adStamp || 0) + 1
    if (!this._unloaded) this.setData({ adBackground: true })
  },
  onUnload() { this._unloaded = true; this.visible = false },
  onShareAppMessage(e) {
    const card = share.card('rotation')
    if (e && e.from === 'button' && this.data.screen === 'report' &&
        e.target && e.target.dataset && e.target.dataset.kind === 'rules') {
      const { names, limit } = this._view
      card.title = names.length + ' 人轮台 · ' + this.data.rule + '，下一场自动排队'
      card.path += '?size=' + names.length + '&limit=' + limit
    }
    return card
  },
  onShareTimeline() { return share.timeline('rotation') },
  refreshHistory() {
    const history = this._history.map(m => ({
      ended: m.ended, when: date(m.ended), size: m.names.length, count: m.winners.length,
      leaders: rotation.standings(m).ranking.filter(p => p.rank === 1).map(p => p.name).join('、')
    }))
    this.setData({ history })
  },
  persist() {
    store.write(key, { active: this._active || null, history: this._history })
  },
  choose(e) {
    const { field, value } = e.currentTarget.dataset
    if (this.data.screen !== 'setup') return
    if (field === 'size' && rotation.sizeOptions.includes(value)) this.setData({ size: value })
    if (field === 'limit' && rotation.limits.includes(value)) this.setData({ limit: value })
    if (field === 'shuffled') this.setData({ shuffled: !this.data.shuffled })
  },
  type(e) {
    const { id } = e.currentTarget.dataset
    const labels = this.data.labels.slice()
    labels[id] = { ...labels[id], text: e.detail.value }
    this.setData({ labels })
  },
  start() {
    if (this.data.screen !== 'setup' || this._active) return
    const { labels, size, limit, shuffled } = this.data
    try {
      this._active = rotation.create(labels.slice(0, size).map(s => s.text), limit, shuffled && Math.random)
    } catch (err) { return device.tip(err.message) }
    this._lastTap = -Infinity
    this.persist()
    this.present(this._active, 'play')
  },
  present(match, screen) {
    this._view = match
    const board = rotation.standings(match)
    this._rounds = board.rounds
    const playing = screen === 'play'
    const next = { ...board, screen, navTitle: playing ? '球房轮台' : screen === 'rank' ? '本场排名' : '轮台战报',
      ready: playing || screen === 'rank', panel: screen === 'rank' ? 'rank' : '',
      canRematch: !this._active, rounds: board.rounds.slice(0, take), limit: match.limit }
    if (this.data.screen !== screen) {
      if (!next.ready || !this.data.ready) next.spaceForAd = false
      if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    }
    this.setData(next, () => { if (playing) scoreAd.measure(this) })
  },
  more() { this.setData({ rounds: this._rounds.slice(0, this.data.rounds.length + take) }) },
  win(e) {
    const { id, count } = e.currentTarget.dataset
    if (this.data.screen !== 'play' || !this._active || count !== this.data.count ||
        !this.data.pair.some(p => p.id === id) || Date.now() - this._lastTap < 450) return
    this._lastTap = Date.now()
    this._active = { ...this._active, winners: this._active.winners + id }
    this.persist()
    this.present(this._active, 'play')
    device.vibrate()
  },
  undo() {
    if (this.data.screen !== 'play' || !this._active || !this.data.count) return
    this._lastTap = -Infinity
    this._active = { ...this._active, winners: this._active.winners.slice(0, -1) }
    this.persist()
    this.present(this._active, 'play')
    device.vibrate()
  },
  rank() { if (this._active) this.present(this._active, 'rank') },
  finish() {
    if (!this._active || this._confirming) return
    const match = this._active
    const played = !!match.winners.length
    this._confirming = true
    wx.showModal({
      title: played ? '结束本场轮台？' : '取消本场轮台？',
      content: played ? '生成本场排名与逐局记录，仅保存在这台设备。' : '还没有胜局，会返回开局设置。',
      confirmText: played ? '结束对局' : '取消本场', cancelText: '继续打',
      success: res => {
        this._confirming = false
        if (!res.confirm || this._unloaded || match !== this._active) return
        this._active = null
        if (played) {
          this._history = [{ ...match, ended: Date.now() }, ...this._history].slice(0, historyLimit)
          this.refreshHistory()
        }
        this.persist()
        if (!played) return this.setup(match)
        this._fromHistory = false
        this.present(this._history[0], 'report')
      },
      fail: () => { this._confirming = false }
    })
  },
  setup(match) {
    const labels = initialNames()
    if (match) match.names.forEach((name, i) => { labels[i].text = name })
    this._view = null
    this._setupDraft = null
    this.setData({ screen: 'setup', navTitle: '球房轮台', ready: false, panel: '', labels, count: 0,
      size: match ? match.names.length : 4, limit: match ? match.limit : 0, pair: [], rounds: [], ranking: [], waiting: [] })
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  again() { if (!this._active) this.setup(this._view) },
  history() {
    if (this.data.screen === 'setup') {
      const { labels, size, limit, shuffled } = this.data
      this._setupDraft = { labels, size, limit, shuffled }
    }
    this.setData({ screen: 'history', navTitle: '轮台记录', ready: false })
  },
  leaveHistory() {
    if (this._active) return this.present(this._active, 'play')
    const draft = this._setupDraft
    this.setup()
    if (draft) this.setData(draft)
  },
  readReport(e) {
    const match = this._history[e.currentTarget.dataset.index]
    if (!match) return
    this._fromHistory = true
    this.present(match, 'report')
  },
  remove() {
    if (this.data.screen !== 'report') return
    const match = this._view
    device.confirm('删除这场轮台记录？', '删除后无法恢复。', '删除', () => {
      if (this._unloaded || this._view !== match) return
      this._history = this._history.filter(m => m !== match)
      this.persist()
      this.refreshHistory()
      this._view = null
      if (this._history.length) this.history()
      else this.leaveHistory()
    })
  },
  back() {
    const { screen } = this.data
    if (screen === 'rank') return this.present(this._active, 'play')
    if (screen === 'history') return this.leaveHistory()
    if (screen === 'report') return this._fromHistory ? this.history() : this.setup()
    device.back()
  }
})
