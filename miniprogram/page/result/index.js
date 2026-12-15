const device = require('../../lib/device')
const game = require('../../lib/game')
const ads = require('../../lib/ads')
const store = require('../../lib/store')
const results = require('../../lib/results')
const poster = require('../../lib/poster')
const split = require('../../lib/split')
const theme = require('../../lib/theme')

Page({
  data: {
    ...ads.data('result'), backButton: true, info: null, posterPath: '',
    players: [], log: [], expanded: false, rivalry: null, generating: false,
    billOpen: false, bill: {}, split: null
  },
  ...ads.events,
  toggleTheme: theme.toggleTheme,
  onShow() { theme.refresh(this) },
  onLoad(query) {
    this.setData(device.header())
    const records = store.history()
    const record = records.find(item => item.id === query.id)
    if (!record) return
    this.record = record
    this.setData({
      info: results.summary(record), players: results.players(record),
      log: record.log.slice().reverse(), count: record.count,
      rivalry: results.rivalry(record, records),
      bill: {
        hourly: false, amount: '', people: record.config.names.length,
        minutes: String(Math.ceil(record.elapsed / 60000) || '')
      }
    })
  },
  onReady() {
    if (this.record) this.makePoster()
  },
  makePoster(preview) {
    if (this.data.generating) return
    this.setData({ generating: true })
    poster.render(this, this.data.info, this.data.players).then(path => {
      this.setData({ posterPath: path, generating: false })
      if (preview) wx.previewImage({ urls: [path] })
    }).catch(() => {
      this.setData({ generating: false })
      if (preview) device.tip('暂时无法生成图片，可直接分享比分')
    })
  },
  preview() {
    if (this.data.posterPath) wx.previewImage({ urls: [this.data.posterPath] })
    else this.makePoster(true)
  },
  toggleLog() { this.setData({ expanded: !this.data.expanded }) },
  toggleBill() { this.setData({ billOpen: !this.data.billOpen }) },
  updateBill(changes) {
    const bill = { ...this.data.bill, ...changes }
    this.setData({ bill, split: split.calculate(bill) })
  },
  chooseBill(e) {
    const hourly = e.currentTarget.dataset.hourly
    if (hourly !== this.data.bill.hourly) this.updateBill({ hourly, amount: '' })
  },
  typeBill(e) {
    this.updateBill({ [e.currentTarget.dataset.field]: e.detail.value })
  },
  changePeople(e) {
    const people = this.data.bill.people + Number(e.currentTarget.dataset.delta)
    if (people >= 2 && people <= 20) this.updateBill({ people })
  },
  rematch() {
    const { mode, config } = this.record
    const current = store.current(mode)
    const start = () => {
      store.write(mode, game.create(mode, config))
      wx.redirectTo({ url: game.MODES[mode].path })
    }
    if (current.count || current.started !== null) {
      return device.confirm('替换当前对局？', '还有一场' + this.data.info.title + '未结算。重新开局将覆盖它的比分。', '重新开局', start)
    }
    start()
  },
  remove() {
    device.confirm('删除本场战绩？', '本场比分和记分明细将从这台设备移除。', '删除', () => {
      store.write('history', store.history().filter(item => item.id !== this.record.id))
      device.back()
    })
  },
  back: device.back,
  onShareAppMessage() {
    const { info, posterPath } = this.data
    if (!info) return { title: 'Black8 台球记分', path: game.MODES.eight.path, imageUrl: '/assets/share.jpg' }
    return {
      title: info.title + '  ' + info.scores + ' · ' + info.outcome,
      path: game.MODES[info.mode].path,
      imageUrl: posterPath || '/assets/share.jpg'
    }
  }
})
