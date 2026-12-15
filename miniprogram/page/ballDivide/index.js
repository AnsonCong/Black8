const draw = require('../../lib/draw')
const store = require('../../lib/store')
const device = require('../../lib/device')
const ads = require('../../lib/ads')
const names = require('../../lib/names')
const theme = require('../../lib/theme')

Page({
  data: {
    ...ads.data('draw'), backButton: true, panel: '', names: [], seen: [], seenCount: 0,
    ready: false, dealt: false, pressing: -1, revealed: -1, visibleBalls: []
  },
  ...ads.events,
  back: device.back,
  ...names,
  editName(e) {
    this.hideHand()
    names.editName.call(this, e)
  },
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
  onPageScroll() { this.hideHand() },
  onResize() { this.hideHand() },
  onShareAppMessage() {
    this.hideHand()
    return { title: '三人分球，按住看自己的 5 颗球 · Black8', path: '/page/ballDivide/index', imageUrl: '/assets/share.jpg' }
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
  guardTouches(e) {
    if (e.touches && e.touches.length > 1) this.hideHand()
  },
  onTouchStart(e) {
    this.hideHand()
    const index = Number(e.currentTarget.dataset.index)
    if (this.data.panel || !this.data.dealt || !Number.isInteger(index) ||
      !this.match.hands[index] || (e.touches && e.touches.length !== 1)) return
    const touch = e.touches && e.touches[0]
    this.holdStart = touch && { id: touch.identifier, x: touch.clientX, y: touch.clientY }
    this.setData({ pressing: index })
    this.holdTimer = setTimeout(() => {
      if (this.data.pressing !== index || this.data.panel) return
      const seen = this.match.seen.slice()
      seen[index] = true
      this.update({ ...this.match, seen })
      this.setData({ revealed: index, visibleBalls: this.match.hands[index] })
      device.vibrate()
    }, 260)
  },
  onTouchMove(e) {
    const start = this.holdStart
    const touch = e.touches && e.touches[0]
    // 容忍手指按住时的小幅抖动，滑动或换指立即收起。
    if (!start || !touch || e.touches.length !== 1 || start.id !== touch.identifier ||
      Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 12) this.hideHand()
  },
  hideHand() {
    clearTimeout(this.holdTimer)
    this.holdTimer = null
    this.holdStart = null
    if (this.data.pressing >= 0 || this.data.revealed >= 0) {
      this.setData({ pressing: -1, revealed: -1, visibleBalls: [] })
    }
  }
})
