const noticeVersion = '2'
const reportDays = 365

function dataCenter() {
  wx.navigateTo({ url: '/page/privacy/index' })
}

function openContract(fallback = dataCenter) {
  if (typeof wx.openPrivacyContract !== 'function') return fallback()
  try { wx.openPrivacyContract({ fail: fallback }) } catch (err) { fallback() }
}

// Let WeChat present its native authorization dialog on an explicit tap only.
// Restoring a session may check consent, but must never pop up a dialog on the home page.
function authorize(explicit) {
  if (typeof (explicit ? wx.requirePrivacyAuthorize : wx.getPrivacySetting) !== 'function') return Promise.resolve()
  return new Promise((resolve, reject) => {
    const fail = () => {
      const error = new Error('尚未同意隐私指引，可继续使用本机记分')
      error.code = 'CONSENT'
      reject(error)
    }
    const callbacks = {
      success: result => !explicit && result && result.needAuthorization ? fail() : resolve(),
      fail
    }
    try {
      if (explicit) wx.requirePrivacyAuthorize(callbacks)
      else wx.getPrivacySetting(callbacks)
    } catch (err) { fail() }
  })
}

module.exports = { noticeVersion, reportDays, dataCenter, openContract, authorize }
