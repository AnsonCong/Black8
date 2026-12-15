const device = require('./device')
const cups = require('./cup-store')
const rules = require('./tournament')
const { labels } = require('./variants')
const data = {
  quick: false, form: {}, extra: false, names: '', line: '', consent: false, today: '', preview: null, milestones: {},
  races: [{ key: 'race', text: '常规轮' }, { key: 'semiRace', text: '半决赛' }, { key: 'finalRace', text: '决赛' }],
  reds: [6, 10, 15], breaks: Object.keys(rules.breakers).map(key => ({ key, label: rules.breakers[key] })),
  dates: [{ key: 'deadline', text: '报名截止' }, { key: 'checkIn', text: '开始签到' }, { key: 'drawAt', text: '抽签时间' }],
  awards: [{ key: 'gold', text: '冠军奖金或奖品' }, { key: 'silver', text: '亚军奖金或奖品' },
    { key: 'awardNote', text: '颁奖时间与领取地点' }]
}
function milestones(form) {
  const result = {}
  for (const { key } of data.dates) {
    const [day, at] = (form[key] || '').split('T')
    result[key] = { day, at: at || '', text: (form[key] || '').replace('T', ' ') }
  }
  return result
}
function telephone(value, consent, line) {
  const phone = value.replace(/[- ()]/g, '')
  if (!phone && !line) return {}
  const valid = line ? /^(1[3-9]\d{9}|0\d{9,11}|400\d{7})$/ : /^1[3-9]\d{9}$/
  rules.check(valid.test(phone), line ? '请填写对外咨询手机号或带区号的座机' : '手机号码格式不正确')
  rules.check(consent, line ? '请单独同意公开赛事咨询电话' : '请同意本场联系用途，或清空号码')
  return { phone, consent: true }
}
const actions = {
  editor(mode, id) {
    const quick = mode === 'quick'
    const item = mode === 'draft' && cups.drafts().find(row => !id || id === row.id)
    this._draftId = item ? item.id : ''
    const form = rules.initial(quick)
    if (item) Object.assign(form, item.config)
    this.setData({ quick, form, milestones: milestones(form), today: rules.calendar(Date.now()), view: 'edit', extra: !!item,
      navTitle: quick ? '朋友快赛' : '球房办赛', error: '' })
  },
  edit(e) {
    const { field, value } = e.currentTarget.dataset
    const input = value === undefined ? e.detail.value : value
    const update = { ['form.' + field]: input, error: '' }
    if (field === 'published') Object.assign(update, { consent: false, line: '' })
    this.setData(update)
  },
  extra() { this.setData({ extra: !this.data.extra }) },
  cityPicked(e) {
    const values = e.detail.value
    this.setData({ 'form.province': values[0] || '', 'form.city': rules.cityName(values), region: values, error: '' })
  },
  setMilestone(e) {
    const { field, part } = e.currentTarget.dataset
    const form = this.data.form
    let [day, at] = (form[field] || form.day + 'T' + form.time).split('T')
    if (part === 'day') day = e.detail.value
    if (part === 'at') at = e.detail.value
    const value = part === 'clear' ? '' : day + 'T' + at
    this.setData({ ['form.' + field]: value, milestones: milestones({ ...form, [field]: value }) })
  },
  saveDraft() {
    this.guard(() => {
      this._draftId = cups.saveDraft(this.data.form, this._draftId)
      device.tip('已保存至我的赛事 · 草稿')
    })
  },
  previewEvent() {
    this.guard(() => {
      const { form, quick, names, line, consent } = this.data
      const config = rules.config(form, quick)
      if (quick) {
        const players = rules.roster(names)
        return this.draw({ ...config, local: true, players, games: [], owner: true, phase: 'OPEN' }, false)
      }
      if (config.published) telephone(line, consent, true)
      const preview = { ...config, project: labels[config.game], breakerText: rules.breakers[config.breaker],
        when: config.day + ' ' + config.time }
      this.toView('preview', '发布预览', { preview, info: preview })
    })
  },
  publish() {
    if (this.data.busy || this.data.view !== 'preview') return
    this.requirePlayer(async me => {
      const { line, consent, form } = this.data
      this._scope = me.accountScope
      this.setData({ busy: true, error: '' })
      try {
        const config = rules.config(form, false)
        const body = { config, ...(config.published ? telephone(line, consent, true) : {}) }
        const result = await cups.write(this, '', body)
        if (this._draftId) cups.dropDraft(this._draftId)
        if (this._unloaded) return
        this._id = result.id
        this.setData({ line: '', consent: false, preview: null, view: 'detail', navTitle: '我的赛事' })
        await this.pull(true)
      } catch (err) { this.failure(err) }
      finally { if (!this._unloaded) this.setData({ busy: false }) }
    })
  },
  beginDraw(e) {
    const cup = this._cup
    if (!cup || !cup.owner || !rules.canDraw(cup)) return
    this.guard(() => this.draw(cup, !!e.currentTarget.dataset.checked))
  },
  draw(cup, checkedOnly) {
    const players = cup.players.filter(p => p.state === 'IN' && (!checkedOnly || p.checked))
    rules.check(players.length >= 4, '至少需要 4 位参赛选手')
    this._draw = { cup, checkedOnly, players, order: players.map(p => p.no) }
    this.toView('draw', '抽签预览', { selected: 0 })
    this.shuffle()
  },
  shuffle() {
    this._draw.order = rules.shuffle(this._draw.order)
    this.previewDraw()
  },
  swap(e) {
    const no = Number(e.currentTarget.dataset.no)
    const { selected } = this.data
    if (!selected || selected === no) return this.setData({ selected: selected ? 0 : no })
    this._draw.order = this._draw.order.map(n => n === no ? selected : n === selected ? no : n)
    this.previewDraw()
  },
  previewDraw() {
    const { cup, players, order } = this._draw
    const games = rules.bracket(order, cup)
    const first = rules.describe({ ...cup, games }).rounds[0].list
    this.setData({ first, selected: 0, drawSize: order.length, drawRounds: games[games.length - 1].round,
      skipped: cup.players.filter(p => p.state === 'IN').length - players.length,
      byes: first.filter(m => m.bye).length, redraw: cup.games.length > 0 })
  },
  lockDraw() {
    if (!this._draw || this.data.busy) return
    const { cup, order, players, checkedOnly } = this._draw
    const confirm = () => this.guard(() => {
      if (this.data.quick && !this._id) {
        const local = cups.quick(cup, players, order)
        this._id = local.id
        this._local = true
        this.present(local, { tab: 'games', view: 'detail' })
        this._draw = null
        return
      }
      return this.execute({ type: 'DRAW', order, checkedOnly }, { tab: 'games', round: 1 })
    })
    if (cup.games.length || this.data.skipped || cup.queue) {
      const text = cup.games.length ? '原有签位和排台会被替换。' :
        '未入签的选手和候补将不参赛，系统会清除他们的联系电话。'
      device.confirm('确认 ' + order.length + ' 人签表？', text, '确认抽签', confirm)
    } else return confirm()
  }
}
module.exports = { data, actions, telephone, milestones }
