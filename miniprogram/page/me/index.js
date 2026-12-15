const device = require('../../lib/device')
const theme = require('../../lib/theme')
const account = require('../../lib/account')
const api = require('../../lib/online')
const avatars = require('../../lib/avatars')
const share = require('../../lib/share')

Page({
  data: { ...account.data, navTitle: '我的', me: null, message: '', connected: false },
  ...account.actions,
  toggleTheme: theme.toggleTheme,
  onLoad() { this.setData({ ...device.header(), connected: api.enabled() }) },
  onShow() {
    theme.refresh(this)
    if (api.ready()) {
      api.profile().then(info => {
        const current = api.identity()
        if (!this._unloaded && current && current.accountScope === info.accountScope) this.present(info)
      }).catch(err => {
        if (!this._unloaded) this.setData({ me: null, message: api.ready() ? err.message : '' })
      })
    } else this.setData({ me: null, message: '' })
  },
  present(info) {
    this.setData({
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
  signIn() { this.requirePlayer(info => this.present(info)) },
  edit() { this.requirePlayer(info => this.present(info), true) },
  room() { wx.navigateTo({ url: '/page/room/index?view=current&online=1' }) },
  history() { wx.switchTab({ url: '/page/history/index' }) },
  rules() { wx.navigateTo({ url: '/page/room/index?view=rules' }) },
  signOut() {
    device.confirm('退出微信登录？', '本机战绩不受影响，联机房间和战绩下次登录后仍可找回。', '退出', async () => {
      this.setData({ me: null })
      try { await api.logout() } catch (err) { device.tip('本机已退出，远端会话到期后失效') }
    })
  },
  onUnload() { this._unloaded = true },
  onShareAppMessage() { return share.card() }
})
