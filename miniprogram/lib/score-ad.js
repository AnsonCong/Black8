// A scoring ad always comes after the last control, in normal document flow.
// Measure the empty anchor, not the ad, so loading an image cannot change eligibility.
const gap = 24

function measure(page) {
  const stamp = page._adStamp = (page._adStamp || 0) + 1
  function available() {
    const d = page.data
    return !page._unloaded && page.visible && !d.adBackground && !d.panel && !d.wide &&
      d.adUnit && !d.adClosed && !d.adHidden
  }
  function set(fits) {
    if (stamp === page._adStamp && available() && page.data.spaceForAd !== fits) {
      page.setData({ spaceForAd: fits })
    }
  }
  if (!available()) return
  if (!wx.createSelectorQuery) return set(false)
  try {
    const w = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
    const inset = w.safeArea ? Math.max(0, (w.screenHeight || w.safeArea.bottom) - w.safeArea.bottom) : 0
    const q = wx.createSelectorQuery()
    q.select('#score-ad-anchor').boundingClientRect()
    q.exec(rects => {
      const r = rects && rects[0]
      // Leave room for a full 16:9 card as well as the shorter 20:7 template.
      const need = r && Math.max(120, Math.ceil(r.width * 9 / 16))
      set(!!r && r.width > 0 && r.top >= 0 && w.windowHeight - inset - r.top >= need + gap)
    })
  } catch (err) { set(false) }
}

module.exports = { measure }
