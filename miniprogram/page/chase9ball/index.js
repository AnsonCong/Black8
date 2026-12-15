const matchPage = require('../../lib/match-page')
const game = require('../../lib/game')
const device = require('../../lib/device')

Page(matchPage('nine', {
  data: { sizes: [2, 3, 4] },
  present(match) {
    const { config, board, steps } = match
    const keys = [1, 2, 3, 4, 5]
    const recent = game.timeline(match, 3).reverse().map((item, i) => {
      const step = steps[steps.length - i - 1]
      const change = step.action.n * (config.linked ? config.names.length - 1 : 1)
      return { ...item, name: config.names[step.before.turn], change: change > 0 ? '+' + change : String(change) }
    })
    return {
      recent, plusKeys: keys.concat(config.plus), minusKeys: keys.concat(config.minus),
      leader: game.leaders(board.scores).length === 1 ? board.scores.indexOf(Math.max(...board.scores)) : -1
    }
  },
  validate(changes) {
    if (![changes.plus, changes.minus].every(n => /^[1-9]\d{0,2}$/.test(String(n)))) return '自定义分值应在 1～999 之间'
    changes.plus = Number(changes.plus)
    changes.minus = Number(changes.minus)
  },
  methods: {
    selectPlayer(e) {
      const turn = Number(e.currentTarget.dataset.index)
      const { board } = this.match
      if (turn === board.turn || !this.data.names[turn]) return
      this.update({ ...this.match, board: { ...board, turn } })
      device.vibrate()
    },
    score(e) {
      const n = Number(e.currentTarget.dataset.value)
      const count = this.match.count
      this.play({ type: 'points', n })
      if (count === this.match.count) device.tip('已达记分上限')
    },
    changeSize(e) {
      if (this.match.count) return
      const size = Number(e.currentTarget.dataset.value)
      const names = game.DEFAULT_NAMES.slice(0, size).map((name, i) => this.data.names[i] || name)
      if (this.data.panel === 'settings') this.setData({ 'draft.names': names })
      else this.update(game.configure(this.match, { names }))
    },
    typeStep(e) {
      this.setData({ ['draft.' + e.currentTarget.dataset.field]: e.detail.value })
    }
  }
}))
