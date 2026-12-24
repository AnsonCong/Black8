const api = require('./online')
const device = require('./device')
const feed = require('./room-feed')
const avatars = require('./avatars')
const local = require('./local-room')
const invite = require('./invite')
const share = require('./share')
const { newRoomSetup, rememberSetup } = require('./room-setup')

function reason(err) {
  const text = err && err.message || '暂时无法连接'
  if (text.length > 16) wx.showModal({ title: '操作提示', content: text, showCancel: false })
  else device.tip(text)
}

const actions = {
  connect() {
    this.requirePlayer(me => this.onlineStart(me, 'current'))
  },
  async onlineStart(me, mode) {
    if (this._unloaded) return
    if (api.pending()) {
      this.setData({ unresolved: true, screen: 'recover', navTitle: '核实上一笔' })
      return
    }
    if (me.roomId) {
      if (mode !== 'current') device.tip('已回到你的活动房间')
      return this.watch(me.roomId)
    }
    if (me.requestId) return this.waitForSeat(me.requestId)
    if (mode === 'current') return this.endView('暂时没有进行中的房间')
    this.setData({ busy: true })
    try {
      if (mode === 'join') {
        const key = this.data.scene ? { scene: this.data.scene } : { code: this.data.code }
        const request = await api.write('/join-requests', key)
        this.waitForSeat(request.requestId)
      } else {
        const config = newRoomSetup(this.data.setup)
        const reply = await api.write('/rooms', config)
        rememberSetup(config)
        this.watch(reply.roomId)
      }
    } catch (err) {
      if (mode === 'join' && err.code === 'INVITE' && this.data.scene) this.changeCode()
      this.setData({ unresolved: !!api.pending() })
      reason(err)
    } finally { this.setData({ busy: false }) }
  },
  async recover() {
    if (this.data.busy) return
    this.setData({ busy: true })
    try {
      const pending = api.pending()
      const reply = await api.write(null, null, true)
      if (reply.roomId && pending && pending.path === '/rooms') rememberSetup(pending.data)
      this.setData({ unresolved: false, screen: 'recover', navTitle: '核实上一笔' })
      if (reply.requestId) this.waitForSeat(reply.requestId)
      else if (reply.roomId) this.watch(reply.roomId)
      else this.endView('上一笔已核实，请返回首页查看')
    } catch (err) {
      this.setData({ unresolved: !!api.pending() })
      if (!api.pending() && this.data.screen === 'recover') this.endView('请重新进入牌桌查看最新记录')
      else if (this._feed) this._feed.pull(true)
      reason(err)
    } finally { this.setData({ busy: false }) }
  },
  waitForSeat(id) {
    this.stopWatch()
    this._request = id
    this.setData({ screen: 'request', navTitle: '等待入座', requestHint: '请房主确认你的昵称和申请尾号', requestTail: id.slice(-4) })
    const poll = async () => {
      if (!this._visible || this._request !== id) return
      try {
        const record = await api.call('GET', '/join-requests/' + id)
        if (!this._visible || this._request !== id) return
        if (record.state === 'APPROVED') return this.watch(record.roomId)
        if (record.state !== 'PENDING') return this.endView(record.state === 'REJECTED' ? '房主已拒绝本次申请' : '申请已失效，请重新加入')
        this.setData({ requestHint: '请房主确认昵称和申请尾号 · ' + Math.max(0, Math.ceil((record.expiresAt - Date.now()) / 1000)) + ' 秒' })
      } catch (err) {
        if (['AUTH', 'ACCOUNT', 'ACCOUNT_GONE', 'CONSENT', 'NOT_FOUND'].includes(err.code)) return this.endView(err.message)
        this.setData({ requestHint: '网络不稳定，正在重试' })
      }
      if (this._visible && this._request === id) this._poll = setTimeout(poll, 1800)
    }
    poll()
  },
  async cancelRequest() {
    if (!this._request) return
    try {
      await api.call('DELETE', '/join-requests/' + this._request)
      this.endView('已取消入座申请')
    } catch (err) { reason(err) }
  },
  stopWatch() {
    if (this._feed) this._feed.stop()
    this._feed = null
    clearTimeout(this._poll)
    clearInterval(this._timer)
  },
  watch(id) {
    this.stopWatch()
    this._request = null
    this._roomId = id
    this._privateKey++
    if (!this._visible) return
    this.setData({ connection: '同步中', online: true, unresolved: !!api.pending(), scene: '', code: '', qr: null })
    this._feed = feed.follow(id,
      room => this.accept(room, false),
      state => {
        const previous = this.data.connection
        if (previous !== state) this.setData({ connection: state }, () => {
          if (previous === '重连中') this.measureAd()
        })
        if (state === '重连中') this.hideBalls()
      },
      err => this.endView(err.message),
      canClaim => this.setData({ canClaim }))
    this._timer = setInterval(() => {
      const r = this.data.room
      if (r && r.state === 'WAITING') {
        const valid = !!r.invite && r.invite.expiresAt > Date.now()
        if (!valid && this.data.table.inviteValid) {
          this.clearInviteCode()
          this.setData({ 'table.inviteValid': valid, qr: null })
        }
        const applicants = (r.applications || []).filter(q => q.expiresAt > Date.now())
        if (applicants.length !== (r.applications || []).length) this.setData({ 'room.applications': applicants })
      }
    }, 3000)
  },
  async restoreOnline() {
    try {
      const auth = await api.login()
      if (!this._visible) return
      if (this._scope && auth.accountScope !== this._scope) return this.endView('微信账号已变更，请重新进入')
      if (this._roomId) this.watch(this._roomId)
      else if (this._request) this.waitForSeat(this._request)
    } catch (err) { this.endView(err.message) }
  },
  endView(message) {
    this.stopWatch()
    this.clearInviteCode()
    avatars.clearRoom(this)
    this._roomId = null
    this._request = null
    this.hideBalls()
    this.setData({
      screen: 'closed', navTitle: '同桌记分', closeMessage: message, room: null, table: null, form: null,
      preview: null, receipt: null, accountPanel: '', busy: false, unresolved: false, qr: null
    })
  },
  async send(input) {
    const { room, busy } = this.data
    if (busy || !room) return false
    const { type } = input
    const action = { ...input }
    if (!['PAIR', 'CONFIRM', 'ACK_DRAW'].includes(type)) action.expectedSeq = room.seq
    if (['HU', 'KONG', 'VECTOR', 'PAIR'].includes(type)) {
      action.handNo = room.handNo
      action.epoch = room.epoch
    }
    if (type === 'CONFIRM') action.epoch = room.epoch
    if (!room.local && (this.data.connection === '重连中' || this.data.unresolved)) {
      device.tip('请先同步当前比分')
      return false
    }
    this.setData({ busy: true })
    try {
      if (room.local) {
        const next = local.command(room, action)
        if (next) this.accept(next, true)
        else this.endView('本机对局已取消')
        return true
      }
      const reply = await api.write('/rooms/' + room.roomId + '/commands', action)
      if (this._unloaded || room.roomId !== this._roomId) return false
      if (['LEAVE', 'END_DRAW', 'CANCEL'].includes(type)) {
        this.endView(type === 'END_DRAW' ? '本次分球已结束，球号已清除' : '已离开房间')
        return true
      }
      // Read a committed snapshot before unlocking buttons, even when a concurrent push arrived first.
      const latest = await api.call('GET', '/rooms/' + room.roomId)
      if (this._unloaded || latest.roomId !== this._roomId) return false
      const current = this.data.room
      this.accept(current && current.revision > latest.revision ? current : latest, type !== 'ACK_DRAW')
      return latest.revision >= reply.revision
    } catch (err) {
      if (err.code === 'STALE' && this.data.room) {
        this.accept(this.data.room, true)
        if (this._feed) this._feed.pull(true)
      }
      this.setData({ unresolved: !!api.pending() })
      if (err.code === 'NETWORK' && !api.pending() && this._feed) {
        this.setData({ connection: '重连中' })
        this._feed.pull(true)
      }
      reason(err)
      return false
    } finally { this.setData({ busy: false }) }
  },
  ...invite.hostActions,
  async showBalls() {
    const { room, connection } = this.data
    if (!room || !room.handNo || room.game !== 'DRAW' || connection === '重连中') return
    const key = ++this._privateKey
    this.setData({ revealing: true })
    try {
      const hand = await api.call('POST', '/rooms/' + room.roomId + '/hand', { round: room.handNo })
      if (key !== this._privateKey || !this._visible || this._roomId !== hand.roomId ||
        this.data.room.handNo !== hand.round || this.data.room.mySeat !== hand.seat) return
      this.setData({ balls: hand.balls, revealing: false })
      if (!this.data.table.registered) this.send({ type: 'ACK_DRAW', round: hand.round })
    } catch (err) {
      if (key === this._privateKey) { this.hideBalls(); reason(err) }
    }
  },
  hideBalls() {
    this._privateKey++
    if (this.data.balls.length || this.data.revealing) this.setData({ balls: [], revealing: false })
  },
  onShareAppMessage(event) {
    this.hideBalls()
    const data = event && event.from === 'button' && event.target && event.target.dataset
    const token = data && data.kind === 'invite' && invite.activeInvite(this)
    if (!token) return share.card()
    const { room, table } = this.data
    let name = table.name
    if (room.game === 'MAHJONG' && room.variant === 'manual') name = '麻将自定义记分'
    if (room.game === 'POKER' || room.game === 'GENERIC') name += '记分'
    return share.invitation(name, room.capacity, invite.path(token))
  }
}
module.exports = { actions, reason }
