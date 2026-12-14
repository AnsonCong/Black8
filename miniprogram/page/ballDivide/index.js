const draw = require('../../lib/draw')
const store = require('../../lib/store')
const device = require('../../lib/device')
const ads = require('../../lib/ads')
const names = require('../../lib/names')
const theme = require('../../lib/theme')

Page({
  data: {
    ...ads.data('draw'), panel: '', names: [], seen: [], seenCount: 0,
    ready: false, dealt: false, revealed: -1, visibleBalls: []
  },
  ...ads.events,
  ...names,
  toggleTheme: theme.toggleTheme,
  onShow() { theme.refresh(this) },
  onLoad() {
    const saved = store.read('draw')
    this.match = draw.valid(saved) ? saved : draw.empty()
    this.setData(device.header())
    this.refresh()
  },
  onHide() { this.hideHand() },
  onUnload() { this.hideHand() },
  onShareAppMessage() {
    this.hideHand()
    return { title: '三人分球，长按查看自己的 5 颗球 · Black8', path: '/page/ballDivide/index', imageUrl: '/assets/share.jpg' }
  },
  onShareTimeline() {
    this.hideHand()
    return { title: '三人分球，传一圈手机就分好 · Black8', imageUrl: '/assets/balls/8.png' }
  },
  refresh() {
    // 其余两手球留在逻辑层，隐藏时不把号码传到页面。
    const { names, seen, hands } = this.match
    this.setData({ names, seen, seenCount: seen.filter(Boolean).length, dealt: !!hands.length, ready: true })
  },
  update(match) {
    this.match = match
    store.write('draw', match)
    this.refresh()
  },
  applyNames(names) {
    this.update({ ...this.match, names })
  },
  closePanel() { this.setData({ panel: '' }) },
  preventMove() {},
  distributeBalls() {
    this.hideHand()
    const deal = () => {
      this.update(draw.deal(this.match.names))
      device.vibrate()
    }
    if (!this.data.dealt) return deal()
    device.confirm('重新分球？', '本轮的全部球号将被替换。', '重新分球', deal)
  },
  resetBalls() {
    this.hideHand()
    device.confirm('结束分球？', '清除本轮球号，保留球友名称。', '结束', () => {
      this.update(draw.empty(this.match.names))
    })
  },
  onTouchStart(e) {
    this.hideHand()
    const index = Number(e.currentTarget.dataset.index)
    if (!this.data.dealt || !this.match.hands[index] || (e.touches && e.touches.length > 1)) return
    this.holdTimer = setTimeout(() => {
      const seen = this.match.seen.slice()
      seen[index] = true
      this.update({ ...this.match, seen })
      this.setData({ revealed: index, visibleBalls: this.match.hands[index] })
      device.vibrate()
    }, 260)
  },
  hideHand() {
    clearTimeout(this.holdTimer)
    if (this.data.revealed >= 0) this.setData({ revealed: -1, visibleBalls: [] })
  }
})
