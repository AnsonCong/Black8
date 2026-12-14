const matchPage = require('../../lib/match-page')
const game = require('../../lib/game')
const snooker = require('../../lib/snooker')

Page(matchPage('snooker', {
  data: { redOptions: [6, 10, 15], fouls: [4, 5, 6, 7] },
  present({ board, steps }) {
    const difference = Math.abs(board.scores[0] - board.scores[1])
    const remaining = snooker.tablePoints(board)
    const balls = snooker.BALLS.slice(1).map((name, i) => ({
      n: i + 1, name, enabled: snooker.canPot(board, i + 1)
    }))
    return {
      difference, remaining, balls, ...snooker.options(board, steps[steps.length - 1]),
      nextBall: board.on === 0 ? '任选彩球' : (board.on === 8 ? '已清台' : '打' + snooker.BALLS[board.on] + '球'),
      overtake: board.on !== 8 && difference > remaining ? difference - remaining : 0
    }
  },
  methods: {
    changeReds(e) {
      this.update(game.configure(this.match, { reds: Number(e.currentTarget.dataset.value) }))
    },
    strike(e) {
      const { type, value } = e.currentTarget.dataset
      this.play({ type, n: Number(value || 0) })
    }
  }
}))
