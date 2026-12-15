const { setup, cardGames, poolGames } = require('./variants')
const { meta } = require('./mahjong-data')
const { setupInfo } = require('./room-view')
const device = require('./device')
const local = require('./local-room')
const invite = require('./invite')

function storedVariant() {
  try {
    const k = wx.getStorageSync('zmp.v3.mahjong.last')
    return Object.keys(meta).includes(k) ? k : 'battle'
  } catch (e) { return 'battle' }
}

const actions = {
  updateSetup(config, online) {
    const isPool = poolGames.includes(config.game)
    const names = this._names || []
    this.setData({
      setup: config, options: setupInfo(config), online: isPool || online, isPool,
      localPlayers: Array.from({ length: config.capacity }, (_, i) => ({ seat: i + 1, name: names[i] || '玩家 ' + (i + 1) })),
      choicesOpen: false
    })
  },
  changeGame(e) {
    const game = e.currentTarget.dataset.game
    if (!poolGames.concat(cardGames).includes(game)) return
    this.updateSetup(setup(game, storedVariant(), this.data.online), this.data.online)
  },
  selectVariant(id) {
    const config = setup('MAHJONG', id, this.data.online)
    if (id === this.data.setup.variant) config.options = this.data.setup.options
    this.updateSetup(config, this.data.online)
    try { wx.setStorageSync('zmp.v3.mahjong.last', id) } catch (e) { /* nonessential */ }
  },
  chooseVariant(e) { this.selectVariant(e.currentTarget.dataset.id) },
  adjust(e) {
    const { cmd, value, field } = e.currentTarget.dataset
    const o = this.data.setup
    if (cmd === 'channel') {
      const online = value === 'online'
      const style = o.variant === 'manual' && !online ? 'HOST' : 'SELF'
      this.updateSetup({ ...o, style }, online)
    } else if (cmd === 'style') this.setData({ 'setup.style': value })
    else if (cmd === 'capacity') this.updateSetup({ ...o, capacity: Number(value) }, this.data.online)
    else if (cmd === 'options') {
      const converted = ['base', 'cap', 'first', 'target', 'reds'].includes(field) ? Number(value) :
        ['closed', 'linked'].includes(field) ? value === 'yes' : value
      const updated = { ...o, options: { ...o.options, [field]: converted } }
      this.setData({ setup: updated, options: setupInfo(updated) })
    } else if (cmd === 'expand') this.setData({ choicesOpen: !this.data.choicesOpen })
  },
  localName(e) {
    const n = Number(e.currentTarget.dataset.index)
    this._names[n] = e.detail.value.trim()
  },
  create() {
    if (this.data.busy) return
    if (!this.data.online) {
      if (local.current()) {
        return device.confirm('继续未完成的本机对局？', '已有一桌在记分，结束或取消后可再开一桌。', '继续', () => this.resumeLocal())
      }
      try { this.accept(local.create(this.data.setup, this._names), true) }
      catch (err) { device.tip(err.message) }
      return
    }
    this.requirePlayer(me => this.onlineStart(me, 'create'))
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
    if (!saved) return this.endView('未找到未完成的牌桌')
    this.setData({ online: false })
    this.accept(saved, true)
  }
}
module.exports = { storedVariant, actions }
