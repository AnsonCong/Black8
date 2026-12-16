const api = require('./online')
const device = require('./device')

const data = { maskedPhone: '', contactLabel: '', checking: false }

function validNumber(phone, publicLine) {
  const format = publicLine ? /^(1[3-9]\d{9}|0\d{9,11}|400\d{7})$/ : /^1[3-9]\d{9}$/
  return typeof phone === 'string' && format.test(phone)
}

function active(page, request) {
  return page._visible && !page._unloaded && page._phoneRequest === request &&
    page._id === request.id && page.data.panel === 'phone'
}

function unavailable(page, request, err) {
  if (!active(page, request)) return
  if (err && page.lostCupAccess(err)) return
  const code = err && err.code
  if (request.dialTicket && (code === 'NETWORK' || code === 'LIMIT')) {
    page.setData({ checking: false, error: code === 'LIMIT' ? '操作频繁，请稍后再试' : '网络异常，请重新拨打' })
    return
  }
  page.close()
  if (code === 'CONTACT_CHANGED') device.tip('号码已更新或已过期，请重新联系')
  else if (code === 'NOT_FOUND' || code === 'DENIED') device.tip('该号码已不可用')
  else device.tip('暂时无法联系，请稍后重试')
}

const actions = {
  async requestPhone(e) {
    const { c, person, panel, busy, checking } = this.data
    if (!this._visible || this._unloaded || this.data.cupAccess !== 'open' || busy || checking || !c || !c.published || c.phase === 'DONE') return
    const player = Number(e.currentTarget.dataset.no || 0)
    if (player === 0 && panel) return
    if (player !== 0 && (!c.owner || panel !== 'person' || !person || person.no !== player || !person.contact)) return
    this.stop()
    const request = this._phoneRequest = { id: this._id, player }
    this.setData({ panel: 'phone', checking: true, maskedPhone: '', error: '',
      contactLabel: player ? '联系选手 · ' + person.name : '联系主办方' })
    try {
      const result = await api.discover('POST', '/discover/phone', { ...request, purpose: 'preview' })
      if (!active(this, request)) return
      if (!result || typeof result.maskedPhone !== 'string' || !/^\d{3}\*{3,5}\d{4}$/.test(result.maskedPhone) ||
          typeof result.dialTicket !== 'string' || !result.dialTicket) return unavailable(this, request)
      // Only the mask crosses the rendering bridge. The short-lived credential stays on this page instance.
      request.dialTicket = result.dialTicket
      this.setData({ maskedPhone: result.maskedPhone, checking: false })
    } catch (err) { unavailable(this, request, err) }
  },

  async dial() {
    const request = this._phoneRequest
    if (!request || !request.dialTicket || !active(this, request) || this.data.checking) return
    if (typeof wx.makePhoneCall !== 'function') return device.tip('当前设备不支持拨号')
    this.setData({ checking: true, error: '' })
    const done = () => {
      if (active(this, request)) this.setData({ checking: false })
    }
    try {
      const { phone } = await api.discover('POST', '/discover/phone', { ...request, purpose: 'dial' })
      if (!active(this, request)) return
      if (!validNumber(phone, request.player === 0) ||
          phone.slice(0, 3) + '*'.repeat(phone.length - 7) + phone.slice(-4) !== this.data.maskedPhone) {
        return unavailable(this, request, { code: 'CONTACT_CHANGED' })
      }
      // Do not write the dial response into setData, storage, logs or clipboard.
      wx.makePhoneCall({ phoneNumber: phone, complete: done, fail: err => {
        if (active(this, request) && !/cancel/i.test(err.errMsg || '')) device.tip('拨号失败，请重试')
      } })
    } catch (err) { unavailable(this, request, err) }
  }
}

module.exports = { data, actions, validNumber }
