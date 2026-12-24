const device = require('../../lib/device')
const ads = require('../../lib/ads')
const theme = require('../../lib/theme')
const api = require('../../lib/online')
const invite = require('../../lib/invite')
const game = require('../../lib/game')
const local = require('../../lib/local-room')
const variants = require('../../lib/variants')
const share = require('../../lib/share')
const store = require('../../lib/store')

Page({
  data: {
    ...ads.data('home'),
    navTitle: '桌麻牌记分工具', active: null, pendingRoom: false, localName: '',
    games: [
      { id: 'eight', name: '中式八球', ball: '8' },
      { id: 'nine', name: '九球追分', ball: '9' },
      { id: 'snooker', name: '斯诺克', ball: '3' },
      { id: 'draw', name: '三人分球', ball: '13' }
    ]
  },
  ...ads.events,
  toggleTheme: theme.toggleTheme,
  onLoad() { this.setData(device.header()) },
  onShow() {
    require('../../lib/cup-ads').leave()
    theme.refresh(this)
    const draft = local.current()
    const stamp = this._stamp = (this._stamp || 0) + 1
    const rotation = store.read('rotation')
    this.setData({ localName: draft ? variants.title(draft) : '', active: null, pendingRoom: false,
      hasRotation: !!(rotation && rotation.active) })
    if (api.ready()) {
      api.profile().then(me => {
        if (stamp === this._stamp) require('../../lib/cup-store').badge(me.cupPending)
        if (stamp === this._stamp) this.setData({ active: me.roomId || null, pendingRoom: !!(me.requestId || api.pending()) })
      }).catch(() => { /* 单机首页始终可用 */ })
    }
  },
  onHide() { this._stamp++ },
  onUnload() { this._unloaded = true },
  rotation() { wx.navigateTo({ url: '/page/rotation/index' }) },
  calculator() { wx.navigateTo({ url: '/page/calculator/index' }) },
  scanInvite() {
    invite.scan(this, value => wx.navigateTo({ url: invite.path(value) }))
  },
  pool(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: id === 'draw' ? '/page/ballDivide/index' : game.MODES[id].path })
  },
  room(e) {
    const { view = 'setup', game, online = 0 } = e.currentTarget.dataset
    const target = game ? '&game=' + game : ''
    wx.navigateTo({ url: '/page/room/index?view=' + view + target + '&online=' + (variants.isOnlineCardGame(game) ? 1 : online) })
  },
  onShareAppMessage() { return share.card() },
  onShareTimeline() { return share.timeline() }
})
