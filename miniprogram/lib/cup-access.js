const api = require('./online')

// The hall, direct links and on-device quick tournaments share one login gate.
// A guest's original route stays on the page, never in storage or the login payload.
const data = { cupAccess: 'guest', cupAccessError: '' }
// A rejected contact request can carry sensitive details. Only show local copy here.
const messages = {
  CONFIG: '联机服务尚未配置，请先使用本机记分',
  CONSENT: '请重新确认登录授权',
  ACCOUNT_GONE: '未找到原账号，请重新登录',
  ACCOUNT: '账号已切换，请重新进入赛事',
  AUTH: '登录已失效，请重新登录'
}
const actions = {
  signInCup() {
    if (!this._visible || this._unloaded || this.data.accountBusy || this.data.accountPanel ||
        this.data.cupAccess === 'checking') return
    if (!api.enabled()) return this.lockCup('CONFIG')
    if (api.ready()) return this.checkCupAccess()
    // Watching doesn't require a nickname. Enrollment and publishing still use requirePlayer.
    this.promptLogin(() => this.checkCupAccess(), true)
  },
  async checkCupAccess() {
    if (!this._visible || this._unloaded) return
    if (!api.ready()) return this.lockCup()
    const entry = this._cupEntry = {}
    let who = api.activeIdentity()
    if (!who) {
      this.setData({ cupAccess: 'checking', cupAccessError: '' })
      try { who = await api.login() } catch (err) {
        if (entry === this._cupEntry && this._visible && !this._unloaded) this.lockCup(err.code || 'NETWORK')
        return
      }
      if (entry !== this._cupEntry || !this._visible || this._unloaded) return
      const current = api.identity()
      if (!current || current.accountScope !== who.accountScope) return this.lockCup()
    }
    if (this._scope && this._scope !== who.accountScope) this.clearPrivate()
    this._scope = who.accountScope
    this.setData({ cupAccess: 'open', cupAccessError: '' })
    return this.onCupReady()
  },
  lockCup(code) {
    this._cupEntry = null
    if (this._scope || this.data.cupAccess === 'open') this.clearPrivate()
    this._scope = null
    const message = code ? messages[code] || '暂时无法恢复登录，请稍后重试' : ''
    this.setData({ cupAccess: api.ready() ? 'retry' : 'guest', cupAccessError: message })
  },
  lostCupAccess(err) {
    const current = api.identity()
    if (current && current.accountScope === this._scope && !['CONSENT', 'ACCOUNT', 'AUTH', 'ACCOUNT_GONE'].includes(err.code)) return false
    this.lockCup(err.code || 'AUTH')
    return true
  },
  cupHome() { wx.switchTab({ url: '/page/home/index' }) }
}

module.exports = { data, actions }
