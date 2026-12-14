const store = require('./store')

function header() {
  let top = 24
  let height = 44
  try {
    const sys = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
    top = sys.statusBarHeight || top
    const capsule = wx.getMenuButtonBoundingClientRect()
    if (capsule && capsule.height > 0 && capsule.top >= top) {
      height = Math.max(40, (capsule.top - top) * 2 + capsule.height)
    }
  } catch (err) {
    // 非手机环境可能拿不到胶囊位置。
  }
  return { statusHeight: top, barHeight: height }
}

function vibrate() {
  if (wx.vibrateShort && store.preferences().haptics) wx.vibrateShort({ type: 'light', fail() {} })
}

function awake(enabled) {
  if (wx.setKeepScreenOn) wx.setKeepScreenOn({ keepScreenOn: enabled, fail() {} })
}

function tip(title) {
  wx.showToast({ title, icon: 'none' })
}

function confirm(title, content, confirmText, onConfirm) {
  wx.showModal({
    title, content, confirmText, confirmColor: '#087952',
    success(res) { if (res.confirm) onConfirm() }
  })
}

function back() {
  if (getCurrentPages().length > 1) wx.navigateBack()
  else wx.switchTab({ url: '/page/history/index' })
}

module.exports = { header, vibrate, awake, tip, confirm, back }
