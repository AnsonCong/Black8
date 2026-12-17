const device = require('../../lib/device')
const theme = require('../../lib/theme')
const account = require('../../lib/account')
const api = require('../../lib/online')
const avatars = require('../../lib/avatars')
const share = require('../../lib/share')
const cups = require('../../lib/cup-store')
const stats = require('../../lib/insights')

Page({
  data: { ...account.data, navTitle: '我的', me: null, message: '', restoring: false, connected: false, pending: 0, recent: null },
  ...account.actions,
  toggleTheme: theme.toggleTheme,
  onLoad() { this.setData({ ...device.header(), connected: api.enabled() }) },
  onShow() {
    require('../../lib/cup-ads').leave()
    this._visible = true
    this.setData({ recent: null, pending: 0 })
    theme.refresh(this)
    if (this.data.accountPanel) return
    if (api.ready()) return this.restoreLogin()
    this.setData({ me: null, message: '', restoring: false })
  },
  async restoreLogin() {
    const request = this._restore = {}
    this.setData({ restoring: true, message: '' })
    try {
      const info = await api.profile()
      const current = api.identity()
      if (this._restore === request && current && current.accountScope === info.accountScope) this.present(info)
    } catch (err) {
      if (this._restore === request) this.setData({ me: null, message: api.ready() ? err.message : '' })
    } finally {
      if (this._restore === request) this.setData({ restoring: false })
    }
  },
  present(info) {
    cups.badge(info.cupPending)
    if (info.cupPending != null) this.loadRecent(info.accountScope)
    this.setData({
      pending: info.cupPending || 0,
      me: { nickname: info.nickname, mark: Array.from(info.nickname || '友')[0],
        avatar: avatars.image(info.avatar), current: !!(info.roomId || info.requestId) },
      message: ''
    })
  },
  openProfile(info) {
    // Closing an unfinished nickname form still leaves a signed-in account to manage.
    this.present(info)
    account.actions.openProfile.call(this, info)
  },
  signIn() {
    if (this.data.restoring || this.data.accountBusy) return
    if (api.ready() && this.data.message) return this.restoreLogin()
    return this.requirePlayer(info => this.present(info))
  },
  edit() { this.requirePlayer(info => this.present(info), true) },
  room() { wx.navigateTo({ url: '/page/room/index?view=current&online=1' }) },
  history() { wx.switchTab({ url: '/page/history/index' }) },
  insights() { wx.navigateTo({ url: '/page/insights/index' }) },
  device() { wx.navigateTo({ url: '/page/device/index' }) },
  events(e) { cups.openMine(Number(e.currentTarget.dataset.role)) },
  async loadRecent(scope) {
    const token = this._recent = {}
    try {
      const res = await api.call('GET', '/records', undefined, undefined, scope)
      if (this._recent !== token || !this._visible || !res.items.length) return
      const { view } = stats.analyze(res.items, stats.initial(res.items), res.now)
      this.setData({ recent: { title: view.title, value: view.main, label: view.mainText,
        count: view.count, range: res.more ? '最近 40 条内 · 近 30 天' : '近 30 天' } })
    } catch (err) { /* 个人入口始终可用 */ }
  },
  onHide() { this._visible = false; this._recent = null; this._restore = null },
  rules() { wx.navigateTo({ url: '/page/room/index?view=rules' }) },
  signOut() {
    device.confirm('退出微信登录？', '本机战绩不受影响，联机房间和战绩下次登录后仍可找回。', '退出', async () => {
      this._recent = null
      this._restore = null
      this.setData({ me: null, pending: 0, recent: null, restoring: false })
      try { await api.logout() } catch (err) { device.tip('本机已退出，远端会话到期后失效') }
    })
  },
  onUnload() { this._unloaded = true; this.onHide() },
  onShareAppMessage() { return share.card() }
})
