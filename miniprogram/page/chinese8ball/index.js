const matchPage = require('../../lib/match-page')
const game = require('../../lib/game')
const device = require('../../lib/device')

Page(matchPage('eight', {
  data: {
    presets: [3, 5, 7, 9, 0],
    breakRules: game.BREAK_RULES
  },
  present(match) {
    const { config, board } = match
    const racks = board.racks.split('').map(Number)
    const point = config.target && Math.max(...board.scores) === config.target - 1
    return {
      drawn: !!match.drawn,
      frame: racks.length + (game.isOver(match) ? 0 : 1),
      rackList: racks.slice(-12).map((p, i, a) => ({ p, num: racks.length - a.length + i + 1 })),
      progress: config.target <= 11 ? Array.from({ length: config.target }, (_, i) => i) : [],
      status: game.isOver(match) ? '已完赛' : (point ? (board.scores[0] === board.scores[1] ? '决胜局' : '赛点') : ''),
      breakRule: game.BREAK_RULES[config.rule]
    }
  },
  validate(changes, match) {
    if (!/^\d{1,2}$/.test(String(changes.target))) return '请输入 1～99，或选自由局'
    changes.target = Number(changes.target)
    if (changes.target && changes.target <= Math.max(...match.board.scores)) return '目标胜局数应高于当前比分'
  },
  methods: {
    score(e) {
      const { index, delta } = e.currentTarget.dataset
      this.play({ type: 'rack', p: Number(index), n: Number(delta) })
    },
    typeTarget(e) {
      this.setData({ 'draft.target': e.detail.value })
    },
    drawFirst() {
      if (this.match.board.racks.length) return
      this.update({ ...game.configure(this.match, { first: Math.floor(Math.random() * 2) }), drawn: true })
      device.vibrate()
    }
  }
}))
