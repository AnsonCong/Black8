const device = require('./device')
const cups = require('./cup-store')
const api = require('./online')
const rules = require('./tournament')
const { telephone } = require('./cup-editor')

const data = { phone: '', signedIn: false, askDay: '', askTime: '', myName: '', checking: false,
  contactLabel: '', person: null, reveal: false }
const actions = {
  openSheet(e) {
    const { panel, no } = e.currentTarget.dataset
    this.stop()
    const c = this.data.c
    const changes = { panel, error: '', line: '', consent: false, names: '', phone: '' }
    if (panel === 'person') changes.person = c.players.find(p => p.no === Number(no))
    if (panel === 'ask') {
      const when = Math.max(Date.now() + this._delta + 60000, c.startAt - 3600000)
      changes.askDay = rules.calendar(when)
      changes.askTime = rules.timeOf(when)
    }
    this.setData(changes)
  },
  enroll() {
    this.stop()
    this.requirePlayer(async me => {
      this._scope = me.accountScope
      await this.pull(true)
      const c = this.data.c
      if (!c || c.self || this._unloaded || !c.canJoin || this.data.syncError) return
      this.stop()
      this.setData({ panel: 'join', line: '', consent: false, myName: me.nickname })
    })
  },
  onLoginDismissed() { this.watch() },
  saveContact() {
    return this.guard(() => {
      const { panel, line, consent, c } = this.data
      const type = panel === 'join' ? 'JOIN' : panel === 'line' ? 'LINE' : 'CONTACT'
      const action = { type, ...(c.published ? telephone(line, consent, type === 'LINE') : {}) }
      if (type === 'JOIN' && !c.published) action.invite = this._invite || c.scene
      if (type === 'CONTACT') rules.check(action.phone, '请填写新号码，或在详情中撤回')
      return this.execute(action, { tab: 'overview' })
    })
  },
  revoke() {
    device.confirm('撤回本场联系电话？', '主办方将不能再通过本场赛事获取你的电话，不影响报名和签到。', '撤回',
      () => this.execute({ type: 'CONTACT' }))
  },
  withdraw() {
    device.confirm('确认取消报名？', '将移除你的报名信息和联系电话，空位由候补选手递补。', '取消报名',
      () => this.execute({ type: 'WITHDRAW' }))
  },
  reply(e) {
    const yes = !!e.currentTarget.dataset.yes
    const send = () => this.execute({ type: 'REPLY', until: String(this.data.c.confirmUntil), yes })
    if (yes) return send()
    device.confirm('确认无法参加？', '将退出赛事并把名额让给候补选手。', '退出赛事', send)
  },
  async requestPhone(e) {
    if (this.data.checking) return
    const no = Number(e.currentTarget.dataset.no || 0)
    const request = this._phoneRequest = {}
    this.stop()
    this.setData({ checking: true, error: '' })
    try {
      const { phone } = await api.discover('POST', '/discover/phone', { id: this._id, player: no })
      if (!this._visible || this._unloaded || request !== this._phoneRequest) return
      this.setData({ panel: 'phone', phone, contactLabel: no ? this.data.person.name : '联系主办方' })
    } catch (err) { this.failure(err); this.watch() }
    finally { if (!this._unloaded) this.setData({ checking: false }) }
  },
  dial() {
    if (this.data.phone && wx.makePhoneCall) wx.makePhoneCall({ phoneNumber: this.data.phone,
      fail: err => { if (!/cancel/i.test(err.errMsg || '')) device.tip('无法拨出，请手动拨号') } })
  },
  copyVenue() {
    const c = this.data.c
    const data = [c.city, c.address, c.venue].filter(Boolean).join(' ')
    if (wx.setClipboardData) wx.setClipboardData({ data, fail: () => device.tip('复制失败，请手动查看地址') })
  },
  submitNames() {
    return this.guard(() => {
      const names = rules.roster(this.data.names).map(p => p.name)
      rules.check(names.length + this.data.c.count <= this.data.c.cap, '超过赛事人数上限')
      return this.execute({ type: 'ADD', names }, { tab: 'players' })
    })
  },
  managePlayer(e) {
    const { type } = e.currentTarget.dataset
    const p = this.data.person
    if (type === 'CHECK') return this.execute({ type, player: p.no, checked: !p.checked })
    if (type === 'PHONE_YES') return device.confirm('已与选手本人核实？', p.name + ' 将标记为电话确认。', '已核实',
      () => this.execute({ type, player: p.no }))
    if (type === 'REMOVE') device.confirm('移除「' + p.name + '」？', '移除后会清除报名信息和电话，如有候补将自动递补。', '移除',
      () => this.execute({ type, player: p.no }))
  },
  ask() { return this.execute({ type: 'ASK', day: this.data.askDay, at: this.data.askTime }) },
  makePrivate() {
    device.confirm('从公开大厅撤下？', '会转为邀请赛并删除本场所有电话。已有邀请仍有效，不能转回公开。', '转邀请赛',
      () => this.execute({ type: 'PRIVATE' }))
  },
  cancel() {
    const local = this._local
    device.confirm(local ? '删除本机快赛？' : '确认取消赛事？', local ? '删除后无法恢复。' : '报名和赛事入口会关闭，所留电话会删除。', '确认',
      () => {
        if (!local) return this.execute({ type: 'CANCEL' })
        cups.remove(this._id)
        device.back()
      })
  },
  myEvents() { cups.openMine() }
}
module.exports = { data, actions }
