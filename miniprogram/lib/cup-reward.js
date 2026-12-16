const ads = require('./ads')
const store = require('./store')

const key = 'cup.honor'
const duration = 30 * 86400000

function eligible(c) {
  return !!(c && c.id && !c.local && c.phase === 'DONE' && (c.owner || (c.me && c.self && c.self.state === 'IN')))
}

// 仅在本机记录赛事 ID 和截止时间，不包含账号、昵称、邀请凭证或广告明细。
function expiry(c, grant = false, now = Date.now()) {
  if (!eligible(c)) return 0
  const records = store.read(key) || {}
  const kept = {}
  let changed = false
  for (const id of Object.keys(records)) {
    const until = records[id]
    if (Number.isFinite(until) && until > now) kept[id] = until
    else changed = true
  }
  if (grant && !kept[c.id]) {
    kept[c.id] = now + duration
    changed = true
  }
  if (changed) store.write(key, kept)
  return kept[c.id] || 0
}

// 微信的激励广告实例属于当前页面。关闭海报、切账号或卸载后，旧回调不得写入新弹层。
function release(page) {
  const ticket = page._posterVideo
  page._posterVideo = null
  if (!ticket) return
  for (const event of ['Load', 'Error', 'Close']) {
    const off = ticket.ad['off' + event]
    if (off) {
      try { off.call(ticket.ad, ticket[event]) } catch (err) { /* 已失效的实例不影响免费海报 */ }
    }
  }
}

function prepare(page, c) {
  if (!eligible(c) || !ads.posterVideoId || !wx.createRewardedVideoAd || page.data.honorUntil) return
  const current = () => page._posterVideo === ticket && !page._unloaded && page.data.panel === 'poster' &&
    page.data.c && page.data.c.id === c.id && page._scope === ticket.scope
  const ticket = { scope: page._scope, state: 'loading' }
  ticket.Load = () => {
    if (!current() || ticket.state !== 'loading') return
    ticket.state = 'ready'
    ads.diagnostic('cupPoster', '加载成功')
    page.setData({ videoReady: true })
  }
  ticket.Error = err => {
    if (!current()) return
    const active = ticket.state === 'showing' || page.data.posterKind === 'preview'
    ads.diagnostic('cupPoster', '加载或播放失败', err && err.errCode)
    release(page)
    page.posterResult(0, active ? '暂时无法播放，仍可免费保存标准版' : '')
  }
  ticket.Close = result => {
    if (!current() || ticket.state !== 'showing') return
    release(page)
    if (result && result.isEnded === true) {
      const until = expiry(c, true)
      ads.diagnostic('cupPoster', '完整观看')
      page.posterResult(until, '')
    } else {
      ads.diagnostic('cupPoster', '提前关闭')
      page.posterResult(0, '已退出观看，仍可免费保存标准版')
    }
  }
  try {
    const ad = wx.createRewardedVideoAd({ adUnitId: ads.posterVideoId })
    if (!ad) return
    ticket.ad = ad
    page._posterVideo = ticket
    ad.onError(ticket.Error)
    ad.onClose(ticket.Close)
    ad.onLoad(ticket.Load)
    const loading = ad.load()
    if (loading && loading.then) loading.then(ticket.Load, ticket.Error)
  } catch (err) { ticket.Error(err) }
}

function show(page) {
  const ticket = page._posterVideo
  const d = page.data
  if (!ticket || ticket.state !== 'ready' || !page._visible || d.panel !== 'poster' ||
    d.posterKind !== 'preview' || d.generating || !d.posterPath || !eligible(d.c) || d.honorUntil) return
  ticket.state = 'showing'
  page.setData({ watching: true })
  try {
    const showing = ticket.ad.show()
    if (showing && showing.catch) showing.catch(ticket.Error)
  } catch (err) { ticket.Error(err) }
}

module.exports = { expiry, prepare, show, release }
