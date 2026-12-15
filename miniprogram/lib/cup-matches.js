const device = require('./device')
const rules = require('./tournament')
const records = require('./records')
const data = { round: 0, schedules: [], m: null, matchList: [], options: [], no: 0, refereeIndex: 0,
  x: '', y: '', forfeit: 0, reason: '', chosen: [], candidates: [], linkCount: 0, spectator: false }
const actions = {
  chooseRound(e) {
    const round = Number(e.currentTarget.dataset.round)
    this.setData({ round, matchList: this.data.c.rounds[round - 1].list })
  },
  switchRole() { this.setData({ spectator: !this.data.spectator }) },
  arrange(e) {
    const no = Number(e.currentTarget.dataset.no || 0)
    const list = this.data.matchList.filter(g => g.editable && (!no || g.no === no))
    if (!list.length) return device.tip('本轮没有可以调整的场次')
    const schedules = list.map(m => ({ no: m.no, text: m.left + '  vs  ' + m.right,
      desk: m.desk, day: m.day, at: m.at, minutes: m.minutes || '' }))
    this.toView('plan', no ? '安排第 ' + no + ' 场' : '安排本轮', { schedules })
  },
  scheduleInput(e) {
    const { index, key, clear } = e.currentTarget.dataset
    const schedules = this.data.schedules.slice()
    const change = clear ? { day: '', desk: '', at: '', minutes: '' } : { [key]: e.detail.value }
    schedules[index] = { ...schedules[index], ...change }
    this.setData({ schedules, error: '' })
  },
  copyPlan() {
    const { day, at, minutes } = this.data.schedules[0]
    this.setData({ schedules: this.data.schedules.map(s => ({ ...s, day, at, minutes })) })
    device.tip('已应用首场时间和限时，台号不变')
  },
  savePlans() {
    return this.guard(() => {
      const plans = this.data.schedules.map(s => ({ no: s.no, day: s.day, at: s.at,
        desk: s.desk.trim(), minutes: Number(s.minutes || 0) }))
      rules.validatePlans(this._cup, plans)
      return this.execute({ type: 'PLAN', plans }, { tab: 'games' })
    })
  },
  selectMatch(e) {
    const no = Number(e.currentTarget.dataset.no)
    const c = this.data.c
    const m = c.games.find(g => g.no === no)
    if (!m || m.bye) return
    this.stop()
    const options = [{ no: 0, name: '仅主办方' }, ...c.active.filter(p => !p.proxy)]
    const opponent = c.players.find(p => p.no === (m.a === c.me ? m.b : m.a))
    this.setData({ tab: 'games', round: m.round, matchList: c.rounds[m.round - 1].list, panel: 'match', no,
      m, options, refereeIndex: Math.max(0, options.findIndex(p => p.no === m.referee)), error: '',
      canLink: !!(m.playable && m.mine && m.canReport && opponent && opponent.peer && !this._local),
      x: m.winner ? String(m.x) : '', y: m.winner ? String(m.y) : '', forfeit: 0, reason: '', candidates: [], linkCount: 0 })
  },
  delegate(e) {
    return this.execute({ type: 'REFEREE', no: this.data.no, player: this.data.options[Number(e.detail.value)].no })
  },
  manageGame(e) {
    const type = e.currentTarget.dataset.type
    const { no } = this.data
    const apply = () => this.execute({ type, no })
    if (type === 'STOP') return device.confirm('撤销本场计时？', '撤销后可以调整排期并重新开赛。', '撤销计时', apply)
    if (type === 'DISPUTE') return device.confirm('标记这场有争议？', '请联系主办方核实比分，处理前将暂停本场报分或下轮晋级。', '标记争议', apply)
    return apply()
  },
  setForfeit(e) {
    const no = Number(e.currentTarget.dataset.no)
    this.setData({ forfeit: this.data.forfeit === no ? 0 : no, error: '' })
  },
  submitScore() {
    return this.guard(() => {
      const { m, x, y, forfeit, reason } = this.data
      const type = m.winner ? 'CORRECT' : 'SCORE'
      const action = { type, no: m.no }
      if (forfeit) action.forfeit = forfeit
      else {
        rules.check(x !== '' && y !== '', '请填写双方局分')
        Object.assign(action, { x: Number(x), y: Number(y) })
      }
      if (m.winner) action.reason = reason.trim()
      const winner = rules.validateScore(this._cup.games, m, action)
      const perform = () => this.execute(action, { tab: 'games', round: 0 })
      if (forfeit || m.winner || m.stage === '决赛') {
        const name = winner === m.a ? m.left : m.right
        device.confirm(m.winner ? '确认改判？' : forfeit ? '确认弃权？' : '确认决赛赛果？',
          name + (m.stage === '决赛' ? ' 夺冠，赛事将结算。' : ' 将晋级下一轮。'), '确认', perform)
      } else return perform()
    })
  },
  createScoreRoom() {
    const { m, c } = this.data
    if (!this.data.canLink) return
    wx.navigateTo({ url: '/page/room/index?view=setup&online=1&game=' + c.game + '&target=' + m.target +
      '&breaker=' + c.breaker + '&reds=' + c.reds })
  },
  async listReports() {
    if (!this.data.canLink || this.data.busy) return
    const { m, c } = this.data
    this.setData({ busy: true, error: '' })
    try {
      const opponent = c.players.find(p => p.no === (m.a === c.me ? m.b : m.a))
      const recordsPage = await records.read(this._scope, () => this._visible && this.data.panel === 'match', c.createdAt)
      if (!recordsPage) return
      const candidates = recordsPage.items.filter(r => r.kind === 'ROOM' && r.game === c.game && r.closedAt >= c.createdAt &&
        r.players.some(p => p.peer === opponent.peer) && r.players[0].score !== r.players[1].score)
        .map(r => ({ id: r.id, date: rules.dateTime(r.closedAt),
          text: r.players.map(p => p.name + ' ' + p.score).join('  :  '), selected: false }))
      this.setData({ candidates, panel: 'link', linkCount: 0 })
    } catch (err) { this.failure(err) }
    finally { if (!this._unloaded) this.setData({ busy: false }) }
  },
  backToMatch() { this.setData({ panel: 'match', error: '' }) },
  chooseReport(e) {
    const id = e.currentTarget.dataset.id
    const candidates = this.data.candidates.map(r => ({ ...r, selected: id === r.id ? !r.selected : this.data.c.game === 'SNOOKER' && r.selected }))
    this.setData({ candidates, linkCount: candidates.filter(r => r.selected).length })
  },
  submitReports() {
    const rooms = this.data.candidates.filter(c => c.selected).map(c => c.id).reverse()
    if (!rooms.length) return
    device.confirm('用联机战报登记赛果？', '将按双方账号匹配比分并自动晋级，关联战报只计入这次赛事。', '确认关联',
      () => this.execute({ type: 'SCORE', no: this.data.no, rooms }, { tab: 'games', round: 0 }))
  }
}
module.exports = { data, actions }
