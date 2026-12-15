const device = require('./device')
const api = require('./online')

const roomPath = '/page/room/index'
const prefix = 'ZMP1:'

// 和服务端的 16 字节、无填充 base64url 邀请凭证一致。
function scene(value) {
  if (typeof value !== 'string' || value.length > 66) return ''
  try {
    const decoded = decodeURIComponent(value)
    return /^[A-Za-z0-9_-]{22}$/.test(decoded) ? decoded : ''
  } catch (err) { return '' }
}

function path(value) {
  return roomPath + '?scene=' + value
}

function readScan(input) {
  const { path: target, result } = input || {}
  // 微信小程序码通过 path 返回。只取本应用房间页的 scene，绝不跳转到扫码结果中的地址。
  if (target) {
    if (typeof target !== 'string' || target.length > 1024) return ''
    const [route, query, extra] = target.split('?')
    if (!query || extra !== undefined || ![roomPath, roomPath.slice(1)].includes(route)) return ''
    const params = query.split('&').filter(item => item.startsWith('scene='))
    return params.length === 1 ? scene(params[0].slice(6)) : ''
  }
  if (typeof result !== 'string' || !result.startsWith(prefix)) return ''
  return scene(result.slice(prefix.length))
}

function scan(page, accept) {
  if (page._scanning || page._unloaded) return
  if (!wx.scanCode) return device.tip('当前无法扫码，请输入房间号')
  const request = page._scanning = {}
  const done = (result, error) => {
    if (page._scanning !== request) return
    page._scanning = null
    if (page._unloaded) return
    if (error) {
      if (!/cancel/i.test(error.errMsg || '')) device.tip('无法扫码，请检查相机权限或输入房间号')
      return
    }
    const value = readScan(result)
    if (!value) return device.tip('请扫描房主出示的房间码')
    accept(value)
  }
  try {
    wx.scanCode({ scanType: ['qrCode', 'wxCode'], success: res => done(res), fail: err => done(null, err || {}) })
  } catch (err) { done(null, err) }
}

// 仅在本机生成普通二维码，不把邀请凭证传给外部制码服务。
function roomCode(value) {
  const token = scene(value)
  if (!token) throw new Error('请先更换房间码')
  const qr = require('../vendor/qrcode-generator')(0, 'Q')
  qr.addData(prefix + token)
  qr.make()
  return { kind: 'room', src: qr.createDataURL(8, 32) }
}

function activeInvite(page) {
  const { room, table, screen } = page.data
  if (!page._visible || screen !== 'lobby' || !room || room.state !== 'WAITING' ||
      !table || !table.host || !table.inviteValid || !room.invite || room.invite.expiresAt <= Date.now()) return ''
  return scene(room.invite.scene)
}

function isRelease() {
  try { return wx.getAccountInfoSync().miniProgram.envVersion === 'release' }
  catch (err) { return false }
}

const hostActions = {
  clearInviteCode() {
    this._codeRequest = null
    this._codeCache = null
  },
  async showCode() {
    if (this.data.qr) {
      this._codeRequest = null
      return this.setData({ qr: null })
    }
    const token = activeInvite(this)
    if (!token) return device.tip('请先更换邀请码')
    if (this._codeCache && this._codeCache.token === token) return this.setData({ qr: this._codeCache.qr })
    // 线上小程序码指向已发布的页面。预览版和体验版直接生成可在小程序内识别的码。
    if (!isRelease()) return this.useRoomCode()
    const { room } = this.data
    const request = this._codeRequest = {}
    this.setData({ qr: { kind: 'loading' } })
    let info, denied = false
    try {
      info = await api.call('POST', '/rooms/' + room.roomId + '/mini-code', undefined, undefined, this._scope)
    } catch (err) {
      // 微信制码失败可以换用房间二维码，账号、房主或邀请失效则先同步房间。
      denied = ['ACCOUNT', 'AUTH', 'CONSENT', 'DENIED', 'NOT_FOUND', 'INVITE', 'STALE', 'CLOSED'].includes(err.code)
    }
    if (this._codeRequest !== request) return
    this._codeRequest = null
    if (activeInvite(this) !== token) return this.setData({ qr: null })
    if (denied || (info && info.expiresAt && info.expiresAt !== room.invite.expiresAt)) {
      this.clearInviteCode()
      this.setData({ qr: null, 'table.inviteValid': false })
      if (this._feed) this._feed.pull(true)
      return device.tip('邀请状态已变化，请重新确认')
    }
    const image = info && info.image
    if (typeof image !== 'string' || !info.expiresAt || !/^(iVBORw0KGgo|\/9j\/)/.test(image)) return this.useRoomCode()
    const format = image.startsWith('iVBO') ? 'png' : 'jpeg'
    const qr = { kind: 'mini', src: 'data:image/' + format + ';base64,' + image }
    this._codeCache = { token, qr }
    this.setData({ qr })
  },
  useRoomCode() {
    this._codeRequest = null
    const token = activeInvite(this)
    if (!token) return this.setData({ qr: null })
    try {
      const qr = roomCode(token)
      this._codeCache = { token, qr }
      this.setData({ qr })
    } catch (err) { this.codeUnavailable() }
  },
  codeError(e) {
    const { qr } = this.data
    if (!qr || e.currentTarget.dataset.kind !== qr.kind) return
    if (qr.kind === 'mini') return this.useRoomCode()
    this.codeUnavailable()
  },
  codeUnavailable() {
    this._codeCache = null
    this.setData({ qr: null })
    device.tip('房间码暂不可用，请用六位房间号加入')
  }
}

module.exports = { scene, path, readScan, scan, roomCode, activeInvite, hostActions }
