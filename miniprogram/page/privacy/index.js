const device = require('../../lib/device')
const theme = require('../../lib/theme')
const api = require('../../lib/online')
const privacy = require('../../lib/privacy')
const store = require('../../lib/store')

const prompts = {
  HISTORY: {
    title: '清除全部联机战绩？', confirmText: '清除战绩',
    content: '包括已隐藏的战报和已完赛的参赛记录。清除后无法恢复，同桌及赛事中的参赛昵称会改为「已匿名」。保留账号、当前对局和本机记录。'
  },
  ACCOUNT: {
    title: '注销小程序账号？', confirmText: '确认注销',
    content: '将永久删除账号、昵称、头像及联机战绩关联，撤回入座申请并退出所有设备。同桌保留匿名比分。微信账号和本机记录不受影响。注销后无法恢复。'
  }
}

Page({
  data: {
    navTitle: '隐私与数据', backButton: true, reportDays: privacy.reportDays, poolLimit: store.HISTORY_LIMIT,
    signedIn: false, legacy: false, nickname: '', busy: '', error: '', done: '', active: false
  },
  onLoad(query = {}) {
    const termsPage = query.view === 'terms'
    this.setData({ ...device.header(), termsPage, navTitle: termsPage ? '用户服务协议' : '隐私与数据' })
  },
  onShow() {
    theme.refresh(this)
    if (!this.data.termsPage) this.refreshIdentity()
  },
  onUnload() { this._unloaded = true },
  back: device.back,
  openTerms: privacy.openTerms,
  refreshIdentity() {
    // Reading the policy must work offline. Never sign a visitor in to show this page.
    const me = api.identity()
    this._accountScope = me && me.accountScope
    this.setData({ signedIn: !!me, legacy: !!me && !api.supportsErasure(), nickname: me && me.nickname || '' })
  },
  openPrivacy() {
    privacy.openContract(() => wx.showModal({
      title: '暂时无法打开指引',
      content: '本页可查看数据用途、保存期限和删除方式。请稍后重试或更新微信，也可以在本页提交隐私反馈。',
      showCancel: false
    }))
  },
  currentRoom() { wx.navigateTo({ url: '/page/room/index?view=current&online=1' }) },
  confirmErase(event) {
    const scope = event.currentTarget.dataset.scope
    const owner = this._accountScope
    if (!owner || this.data.busy || this._confirming || !['HISTORY', 'ACCOUNT'].includes(scope)) return
    this._confirming = true
    wx.showModal({
      ...prompts[scope], confirmColor: '#b74128', cancelText: '取消',
      success: result => {
        this._confirming = false
        if (result.confirm && !this._unloaded) return this.erase(scope, owner)
      },
      fail: () => { this._confirming = false }
    })
  },
  async erase(scope, owner) {
    if (this.data.busy) return
    this.setData({ busy: scope, error: '', done: '', active: false })
    try {
      await api.erase(scope, owner)
      if (!this._unloaded) this.setData({
        done: scope === 'ACCOUNT' ? '已注销小程序账号，本机记录已保留。' : '已清除联机战绩，本机记录已保留。'
      })
    } catch (err) {
      if (!this._unloaded) this.setData({ error: err.message, active: err.code === 'ACTIVE' })
    } finally {
      if (!this._unloaded) {
        this.refreshIdentity()
        this.setData({ busy: '' })
      }
    }
  }
})
