// 与流量主后台逐一对应。未填写的广告位停用，不回退到其他场景的 ID。
const units = {
  home: 'adunit-e43292f9ab96bd64',
  pool: 'adunit-629a09d1f73c8161',
  mahjong: 'adunit-67462724a863b88a',
  poker: 'adunit-ce7c351b95dccd62',
  history: 'adunit-1ade0c9cb1af6a67',
  cupReview: 'adunit-5e5ac909a4a6aca8', // 赛事回顾广告，原生模板
  cupHall: 'adunit-b4530893d23d0d54', // 赛事大厅广告，原生模板
  cupPoster: 'adunit-44c029e569c687de' // 赛事荣誉海报解锁，激励视频
}

// 单机桌球和联机桌球共用桌球位；通用记分暂与扑克共用，日志保留具体场景。
const placements = {
  home: units.home,
  eight: units.pool, nine: units.pool, snooker: units.pool, draw: units.pool,
  mahjong: units.mahjong, poker: units.poker, generic: units.poker,
  history: units.history, result: units.history,
  cupReview: units.cupReview, cupHall: units.cupHall,
  rotation: units.pool, calculator: units.mahjong
}

// 按使用场景启用微信原生刷新。分球与桌球共用 ID，但分球不刷新。
const scoreSlots = ['eight', 'nine', 'snooker', 'mahjong', 'poker', 'generic', 'rotation']
const scoreIntervalSeconds = 120

function data(slot = '') {
  return {
    adSlot: slot, adUnit: placements[slot] || '', adHidden: false, adClosed: false,
    adInterval: scoreSlots.includes(slot) ? scoreIntervalSeconds : null
  }
}

function roomSlot(room) {
  if (room.game === 'DRAW') return ''
  if (room.state === 'FINISHED') return 'result'
  return room.state === 'PLAYING' ? room.game.toLowerCase() : ''
}

// Only log the placement and WeChat's numeric result during preview. Never log the event or user data.
function diagnostic(slot, status, code) {
  try {
    const env = wx.getAccountInfoSync && wx.getAccountInfoSync().miniProgram.envVersion
    if (env === 'develop' || env === 'trial') {
      console.info('[广告]', slot, status, /^\d+$/.test(String(code)) ? String(code) : '')
    }
  } catch (err) { /* Ads must not interrupt the page. */ }
}

const events = {
  adLoad() {
    if (this.data.adClosed) return
    diagnostic(this.data.adSlot, '加载成功')
    if (this.data.adHidden) this.setData({ adHidden: false })
  },
  adError(e) {
    diagnostic(this.data.adSlot, '加载失败', e && e.detail && e.detail.errCode)
    this.setData({ adHidden: true })
  },
  adClose() {
    diagnostic(this.data.adSlot, '用户关闭')
    this.setData({ adClosed: true })
  }
}

module.exports = { data, events, roomSlot, diagnostic, posterVideoId: units.cupPoster }
