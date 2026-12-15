const noticeVersion = '2'
// The client acknowledgement is independent of the server's privacy API version.
const agreementVersion = '1'
const reportDays = 365

function dataCenter() {
  wx.navigateTo({ url: '/page/privacy/index' })
}

function openTerms() {
  wx.navigateTo({ url: '/page/privacy/index?view=terms' })
}

function openContract(fallback = dataCenter) {
  if (typeof wx.openPrivacyContract !== 'function') return fallback()
  try { wx.openPrivacyContract({ fail: fallback }) } catch (err) { fallback() }
}

// Let WeChat present its native authorization dialog on an explicit tap only.
// Restoring a session may check consent, but must never pop up a dialog on the home page.
function authorize(explicit) {
  return new Promise((resolve, reject) => {
    const deny = message => {
      const error = new Error(message)
      error.code = 'CONSENT'
      reject(error)
    }
    if (typeof (explicit ? wx.requirePrivacyAuthorize : wx.getPrivacySetting) !== 'function') {
      return deny('当前微信版本无法确认隐私授权，请更新微信或继续本机记分')
    }
    const fail = () => deny('尚未确认隐私授权，可继续使用本机记分')
    const callbacks = {
      success: result => explicit || (result && result.needAuthorization === false) ? resolve() : fail(),
      fail
    }
    try {
      if (explicit) wx.requirePrivacyAuthorize(callbacks)
      else wx.getPrivacySetting(callbacks)
    } catch (err) { fail() }
  })
}

module.exports = { noticeVersion, agreementVersion, reportDays, dataCenter, openTerms, openContract, authorize }
