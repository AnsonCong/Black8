const game = require('./game')
const device = require('./device')
const ads = require('./ads')
const scoreAd = require('./score-ad')
const store = require('./store')
const names = require('./names')
const theme = require('./theme')
const share = require('./share')

function matchPage(mode, options) {
  const info = game.MODES[mode]
  function present(match) {
    const { config, board, steps } = match
    const over = game.isOver(match)
    const turn = mode === 'eight' ? game.breaker(match) : board.turn
    const players = config.names.map((name, i) => ({
      index: i, name, score: board.scores[i], length: String(board.scores[i]).length,
      ball: [1, 2, 3, 5][i], active: i === turn && !over
    }))
    if (match.flipped) players.reverse()
    return {
      players, board, names: config.names, config, turn, over, count: match.count,
      canUndo: !!steps.length, started: match.started !== null, running: match.since !== null,
      clock: game.clockText(game.duration(match, Date.now())),
      rule: game.ruleText(mode, config),
      result: game.resultText(config.names, board.scores),
      ...options.present(match)
    }
  }

  return {
    data: {
      ...present(game.create(mode)), ...ads.data(mode), adBackground: false, title: info.title, mode,
      panel: '', wide: false, spaceForAd: false, backButton: true, prefs: {}, ready: false, ...options.data
    },
    ...ads.events,
    ...names,
    ...options.methods,
    back: device.back,
    toggleTheme: theme.toggleTheme,

    onLoad() {
      this.setData(device.header())
    },
    onReady() { scoreAd.measure(this) },
    onShow() {
      theme.refresh(this)
      this.visible = true
      const match = store.current(mode)
      if (match !== this.match) this.setData({ panel: game.isOver(match) ? 'finish' : '' })
      this.setData({ prefs: store.preferences(), adBackground: false })
      this.renderMatch(match)
    },
    onHide() {
      this.visible = false
      this._adStamp = (this._adStamp || 0) + 1
      if (!this._unloaded && !this.data.adBackground) this.setData({ adBackground: true })
      this.syncTimer()
    },
    onUnload() {
      this._unloaded = true
      this.onHide()
    },
    onShareAppMessage() { return share.card(mode) },
    onShareTimeline() { return share.timeline(mode) },
    onResize() { scoreAd.measure(this) },

    renderMatch(match, ready = true) {
      this.match = match
      this.setData({ ...present(match), ready }, () => {
        if (ready) scoreAd.measure(this)
      })
      this.syncTimer()
    },
    update(match) {
      if (match === this.match) return false
      store.write(mode, match)
      this.renderMatch(match)
      return true
    },
    syncTimer() {
      const running = this.visible && this.match.since !== null
      if (!running && this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }
      if (running && !this.timer) {
        this.timer = setInterval(() => {
          const clock = game.clockText(game.duration(this.match, Date.now()))
          if (clock !== this.data.clock) this.setData({ clock })
        }, 1000)
      }
      const awake = this.visible && (running || this.data.wide) && this.data.prefs.awake
      if (awake !== this.keptAwake) {
        device.awake(!!awake)
        this.keptAwake = awake
      }
    },
    toggleClock() {
      if (this.data.over) return this.finish()
      if (mode === 'snooker' && this.match.started === null) return device.tip('请先选择击球方')
      this.update(game.toggleClock(this.match, Date.now()))
    },
    play(action) {
      if (this.data.panel) return
      if (this.data.over) return this.finish()
      if (!this.update(game.play(this.match, action, Date.now()))) return
      device.vibrate()
      if (this.data.over) {
        if (this.data.wide) this.toggleWide()
        this.finish()
      }
    },
    undo() {
      if (!this.data.canUndo) return
      this.closePanel()
      this.update(game.undo(this.match, Date.now()))
      if (this.data.over) this.finish()
      device.vibrate()
    },
    flip() {
      this.update({ ...this.match, flipped: !this.match.flipped })
    },
    toggleWide() {
      const wide = !this.data.wide
      this.setData({ wide, spaceForAd: false }, () => scoreAd.measure(this))
      theme.refresh(this)
      this.syncTimer()
    },
    reset() {
      if (this.match.started === null && !this.match.count) return
      device.confirm('重置本场？', '清空比分、计时和本场记录，保留球友与赛制。', '重置', () => {
        this.update(game.create(mode, this.match.config))
        this.closePanel()
      })
    },
    openSettings() {
      if (this.data.over) return this.finish()
      this.setData({ panel: 'settings', draft: { ...this.match.config }, draftPrefs: store.preferences() })
    },
    setChoice(e) {
      const { field, value } = e.currentTarget.dataset
      this.setData({ ['draft.' + field]: value })
    },
    setPreference(e) {
      this.setData({ ['draftPrefs.' + e.currentTarget.dataset.field]: e.detail.value })
    },
    saveSettings() {
      const changes = { ...this.data.draft }
      if (options.validate) {
        const error = options.validate(changes, this.match)
        if (error) return device.tip(error)
      }
      const next = game.configure(this.match, changes)
      if (next === this.match) return device.tip('本场进行中，暂时无法更改此项')
      store.write('preferences', this.data.draftPrefs)
      this.setData({ prefs: this.data.draftPrefs })
      this.update(next)
      this.closePanel()
    },
    applyNames(names) {
      this.update(game.configure(this.match, { names }))
    },
    openLog() {
      this.setData({ panel: 'log', log: game.timeline(this.match).reverse() })
    },
    finish() {
      if (!this.match.count) return device.tip('记分后可结算')
      this.resumeClock = this.match.since !== null
      if (this.resumeClock) this.update(game.toggleClock(this.match, Date.now()))
      this.setData({ panel: 'finish' })
    },
    saveResult() {
      if (this.data.panel !== 'finish' || !this.match.count) return
      const result = store.finish(this.match, Date.now())
      if (!result) return device.tip('保存失败，请清理存储空间后重试')
      this.resumeClock = false
      this.setData({ panel: '' })
      // 跳转期间跳过下一场的赛前广告，实际返回本页时才恢复。
      this.renderMatch(store.current(mode), false)
      wx.navigateTo({
        url: '/page/result/index?id=' + result.id,
        fail: () => {
          this.setData({ ready: true })
          device.tip('已保存至「我的 → 本机记录」')
        }
      })
    },
    closePanel() {
      if (this.data.panel === 'finish' && this.resumeClock && this.match.since === null) {
        this.update(game.toggleClock(this.match, Date.now()))
      }
      this.resumeClock = false
      this.setData({ panel: '' }, () => scoreAd.measure(this))
    },
    preventMove() {}
  }
}

module.exports = matchPage
