const { setup, cardGames, poolGames, isOnlineCardGame, supportsLocalRoom } = require('./variants')
const { meta } = require('./mahjong-data')
const { setupInfo } = require('./room-view')
const device = require('./device')
const local = require('./local-room')
const invite = require('./invite')
const settingsKey = 'zmp.v3.room.settings.'

function storedVariant() {
  try {
    const k = wx.getStorageSync('zmp.v3.mahjong.last')
    return Object.keys(meta).includes(k) ? k : 'battle'
  } catch (e) { return 'battle' }
}

// 只记住开桌参数。即使缓存来自旧版本，也不把座位、昵称或比分带进新房间。
function initialSetup(game, online, variant = 'manual') {
  const config = setup(game, variant, online)
  if (!isOnlineCardGame(game)) return config
  let saved
  try { saved = wx.getStorageSync(settingsKey + game) } catch (e) { return config }
  if (!saved || saved.variant !== config.variant) return config
  if (game === 'POKER' && Number.isInteger(saved.capacity) && saved.capacity >= 2 && saved.capacity <= 8) {
    config.capacity = saved.capacity
  }
  if (config.variant === 'battle' && saved.options) {
    const { base, cap, draw, closed } = saved.options
    if ([1, 2, 5, 10].includes(base) && [0, 3, 4, 5].includes(cap) &&
        ['base', 'fan'].includes(draw) && typeof closed === 'boolean') config.options = { base, cap, draw, closed }
  }
  return config
}

// 旧版战报和待恢复的请求可能含统一记分。只归一化新桌参数，保留原房间和战报。
function newRoomSetup(config) {
  return isOnlineCardGame(config.game) && config.style !== 'SELF' ? { ...config, style: 'SELF' } : config
}

function rememberSetup(config) {
  const { game, variant, capacity, style, options } = newRoomSetup(config)
  if (!isOnlineCardGame(game)) return
  try {
    wx.setStorageSync(settingsKey + game, { variant, capacity, style, options })
    if (game === 'MAHJONG') wx.setStorageSync('zmp.v3.mahjong.last', variant)
  } catch (e) { /* 本机偏好保存失败不影响已建好的房间 */ }
}

function setupLocked({ busy, accountBusy, accountPanel, unresolved }) {
  return busy || accountBusy || accountPanel || unresolved
}

const actions = {
  updateSetup(input, online) {
    const config = newRoomSetup(input)
    const isPool = poolGames.includes(config.game)
    const useLocal = supportsLocalRoom(config.game) && !online
    const names = this._names || []
    this.setData({
      setup: config, options: setupInfo(config), online: !useLocal, isPool,
      localPlayers: useLocal ? Array.from({ length: config.capacity }, (_, i) => ({ seat: i + 1, name: names[i] || '玩家 ' + (i + 1) })) : [],
      choicesOpen: false
    })
  },
  changeGame(e) {
    if (setupLocked(this.data)) return
    const game = e.currentTarget.dataset.game
    if (game === this.data.setup.game || !poolGames.concat(cardGames).includes(game)) return
    this.updateSetup(initialSetup(game, this.data.online), this.data.online)
  },
  selectVariant(id) {
    if (setupLocked(this.data)) return
    if (this.data.setup.game === 'MAHJONG' && id === this.data.setup.variant) return
    this.updateSetup(initialSetup('MAHJONG', true, id), true)
  },
  chooseVariant(e) { this.selectVariant(e.currentTarget.dataset.id) },
  adjust(e) {
    if (setupLocked(this.data)) return
    const { cmd, value, field } = e.currentTarget.dataset
    const o = this.data.setup
    if (cmd === 'channel') {
      if (!supportsLocalRoom(o.game)) return
      const online = value === 'online'
      const style = online ? 'SELF' : 'HOST'
      this.updateSetup({ ...o, style }, online)
    } else if (cmd === 'style') {
      if (o.game === 'GENERIC' && ['SELF', 'HOST'].includes(value)) this.setData({ 'setup.style': value })
    } else if (cmd === 'capacity') {
      const capacity = Number(value)
      if (!this.data.options.adjustable || !this.data.counts.includes(capacity) || capacity === o.capacity) return
      this.updateSetup({ ...o, capacity }, this.data.online)
    } else if (cmd === 'options') {
      const converted = ['base', 'cap', 'first', 'target', 'reds'].includes(field) ? Number(value) :
        ['closed', 'linked'].includes(field) ? value === 'yes' : value
      const updated = { ...o, options: { ...o.options, [field]: converted } }
      this.setData({ setup: updated, options: setupInfo(updated) })
    } else if (cmd === 'expand' && o.variant === 'battle') {
      const choicesOpen = !this.data.choicesOpen
      this.setData({ choicesOpen }, () => {
        if (choicesOpen) this.setData({ scrollTarget: 'battle-options' }, () => this.setData({ scrollTarget: '' }))
      })
    }
  },
  localName(e) {
    const n = Number(e.currentTarget.dataset.index)
    this._names[n] = e.detail.value.trim()
  },
  create() {
    if (this.data.screen !== 'setup' || setupLocked(this.data)) return
    if (supportsLocalRoom(this.data.setup.game) && !this.data.online) {
      if (local.current()) {
        return device.confirm('继续未完成的本机对局？', '已有一桌在记分，结束或取消后可再开一桌。', '继续', () => this.resumeLocal())
      }
      try { this.accept(local.create(this.data.setup, this._names), true) }
      catch (err) { device.tip(err.message) }
      return
    }
    return this.requirePlayer(me => this.onlineStart(me, 'create'))
  },
  enterCode(e) { this.setData({ code: e.detail.value.replace(/\D/g, '').slice(0, 6) }) },
  scanInvite() {
    if (this.data.screen !== 'join' || this.data.busy || this.data.accountBusy || this.data.unresolved) return
    if (this.data.scene) this.changeCode()
    invite.scan(this, value => {
      if (this.data.screen === 'join') this.setData({ scene: value, code: '' })
    })
  },
  join() {
    if (this.data.busy || this.data.accountBusy || this.data.unresolved || this._scanning) return
    if (!this.data.scene && !/^\d{6}$/.test(this.data.code)) return device.tip('请输入六位房间号')
    this.requirePlayer(me => this.onlineStart(me, 'join'))
  },
  changeCode() { this.setData({ code: '', scene: '' }) },
  resumeLocal() {
    const saved = local.current()
    const requested = this._query.view === 'resume' && this._query.game
    if (!saved || (requested && requested !== saved.game)) {
      const old = local.archived()
      if (old && (!requested || requested === old.game)) return this.accept(old, true)
      return this.endView('未找到未完成的牌桌')
    }
    this.accept(saved, true)
  }
}
module.exports = { storedVariant, initialSetup, newRoomSetup, rememberSetup, actions }
