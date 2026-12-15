const api = require('./online')
const device = require('./device')
const avatars = require('./avatars')
const privacy = require('./privacy')

const editor = { profileName: '', profileMark: '友', profileAvatar: '', avatarChange: '', canChooseAvatar: false }
const data = { ...editor, accountPanel: '', accountBusy: false, accountError: '', reportDays: privacy.reportDays }

const actions = {
  dataCenter() { if (!this.data.accountBusy) privacy.dataCenter() },
  openPrivacy() { if (!this.data.accountBusy) privacy.openContract() },
  openProfile(me) {
    this._editingScope = me.accountScope
    this._savedPhoto = avatars.image(me.avatar)
    this.setData({ ...editor, accountPanel: 'name', profileName: me.nickname || '',
      profileMark: Array.from(me.nickname || '友')[0], profileAvatar: this._savedPhoto,
      canChooseAvatar: avatars.supported(), accountError: '' })
  },
  chooseAvatar(e) {
    const path = e.detail && e.detail.avatarUrl
    if (this.data.accountBusy || !this.data.canChooseAvatar || this.data.accountPanel !== 'name' || !path) return
    this.setData({ profileAvatar: path, avatarChange: 'replace', accountError: '' })
  },
  removeAvatar() {
    if (this.data.accountBusy || this.data.accountPanel !== 'name') return
    if (this.data.avatarChange) {
      this.setData({ profileAvatar: this._savedPhoto || '', avatarChange: '', accountError: '' })
      return
    }
    this.setData({ profileAvatar: '', avatarChange: 'remove', accountError: '' })
  },
  async requirePlayer(done, edit = false) {
    if (this.data.accountBusy) return
    if (!api.enabled()) {
      wx.showModal({
        title: '暂未开放联机',
        content: '当前可以使用本机记分。联机服务配置完成后再来邀请朋友。',
        showCancel: false
      })
      return
    }
    this._accountNext = done
    if (!api.ready()) {
      this.setData({ accountPanel: 'notice', accountError: '' })
      return
    }
    this.setData({ accountBusy: true, accountError: '' })
    try {
      const me = await api.profile()
      if (this._unloaded) return
      if (edit || !me.nickname) this.openProfile(me)
      else this.finishAccount(me)
    } catch (err) { this.setData({ accountPanel: 'notice', accountError: err.message }) }
    finally { this.setData({ accountBusy: false }) }
  },

  async allowLogin() {
    if (this.data.accountBusy) return
    this.setData({ accountBusy: true, accountError: '' })
    try {
      await api.login(true)
      if (this._unloaded) return
      const me = await api.profile()
      if (!me.nickname) this.openProfile(me)
      else this.finishAccount(me)
    } catch (err) { this.setData({ accountError: err.message }) }
    finally { this.setData({ accountBusy: false }) }
  },

  async submitNickname(e) {
    if (this.data.accountBusy) return
    const value = (e.detail.value.nickname || '').trim()
    if (!value || Array.from(value).length > 16) {
      this.setData({ accountError: '请填写 1 至 16 个字的昵称' })
      return
    }
    this.setData({ accountBusy: true, accountError: '' })
    try {
      const { avatarChange, profileAvatar } = this.data
      let photo
      if (avatarChange === 'replace') photo = await avatars.prepare(profileAvatar)
      if (avatarChange === 'remove') photo = ''
      if (this._unloaded) return
      await api.rename(value, photo, this._editingScope)
      const me = await api.profile()
      if (!this._unloaded) this.finishAccount(me)
    } catch (err) { this.setData({ accountError: err.message }) }
    finally { this.setData({ accountBusy: false }) }
  },

  nicknameReview(e) {
    if (e.detail && e.detail.pass === false) this.setData({ accountError: '该昵称暂不可用，请换一个' })
  },

  finishAccount(me) {
    const next = this._accountNext
    this._accountNext = null
    this._editingScope = null
    this._savedPhoto = ''
    this.setData({ ...editor, accountPanel: '', accountError: '' })
    if (next) Promise.resolve(next(me)).catch(err => device.tip(err.message))
  },

  closeAccount() {
    if (this.data.accountBusy) return
    this._accountNext = null
    this._editingScope = null
    this._savedPhoto = ''
    this.setData({ ...editor, accountPanel: '', accountError: '' })
  },
  blockScroll() {}
}

module.exports = { data, actions }
