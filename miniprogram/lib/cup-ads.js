const ads = require('./ads')

// 大厅、我的赛事和打开的详情共用一次浏览。离开赛事去其他一级页才重新计数。
let visit
function leave() { visit = null }

function pause(page) {
  const observer = page._cupObserver
  page._cupObserver = null
  if (observer) {
    try { observer.disconnect() } catch (err) { /* 页面卸载时观察器可能已失效 */ }
  }
}

function reset(page) {
  pause(page)
  if (page.data.adUnit) page.setData(ads.data())
}

function enter(page) {
  if (!visit) visit = { used: false }
  if (page._cupVisit !== visit) {
    reset(page)
    page._cupVisit = visit
  }
}

function allowed(page, slot) {
  const d = page.data
  if (d.cupAccess !== 'open') return false
  if (slot === 'cupHall') {
    return d.section === 'hall' && d.hall.length >= 4 && !d.next && !d.pendingCount && !d.queue.length &&
      !d.error && !d.mineError
  }
  const c = d.c
  return page._reviewEntry && d.view === 'detail' && d.tab === 'overview' && c && !c.local &&
    !c.owner && c.phase === 'DONE' && !c.nextGame && !d.syncError
}

function canRequest(page, slot) {
  const d = page.data
  return visit && page._cupVisit === visit && !visit.used && page._visible && !page._unloaded &&
    !d.accountPanel && !d.panel && !d.busy && !d.loading && !d.mineLoading && allowed(page, slot)
}

// 锚点本身不占广告高度。只在接近屏幕时挂载组件，已滑过、失败或手动关闭都不补拉。
function observe(page, slot) {
  if (page._unloaded || !page._visible) return
  if (!allowed(page, slot)) return reset(page)
  if (page._cupObserver || !canRequest(page, slot)) return
  const placement = ads.data(slot)
  if (!placement.adUnit) return
  try {
    const options = { thresholds: [0, 0.01] }
    const observer = page.createIntersectionObserver ? page.createIntersectionObserver(options) :
      wx.createIntersectionObserver && wx.createIntersectionObserver(page, options)
    if (!observer) return
    page._cupObserver = observer
    observer.relativeToViewport({ bottom: 160 }).observe('#cup-ad-anchor', result => {
      if (page._cupObserver !== observer || !canRequest(page, slot)) return
      if (!result || !(result.intersectionRatio > 0)) return
      if (result.boundingClientRect && result.boundingClientRect.top < 0) return pause(page)
      visit.used = true
      pause(page)
      page.setData(placement)
    })
  } catch (err) { pause(page) }
}

const events = {
  ...ads.events,
  adError(e) {
    // 原生模板无填充时卸载，迟到的成功事件不能重新挤动赛事卡片。
    ads.diagnostic(this.data.adSlot, '加载失败', e && e.detail && e.detail.errCode)
    this.setData({ adHidden: true, adClosed: true })
  }
}

module.exports = { enter, leave, observe, pause, reset, events }
