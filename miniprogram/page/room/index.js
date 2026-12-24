const theme = require('../../lib/theme')
const device = require('../../lib/device')
const ads = require('../../lib/ads')
const api = require('../../lib/online')
const local = require('../../lib/local-room')
const account = require('../../lib/account')
const avatars = require('../../lib/avatars')
const variants = require('../../lib/variants')
const rules = require('../../lib/mahjong-data')
const view = require('../../lib/room-view')
const setup = require('../../lib/room-setup')
const online = require('../../lib/room-online')
const invite = require('../../lib/invite')
const entry = require('../../lib/hand-page')
const rulePage = require('../../lib/rules-page')

const screens = {
  WAITING: ['lobby', '等待入座'], PLAYING: ['table', '记分'],
  REVIEW: ['review', '核对比分'], FINISHED: ['report', '本场战报'], ARCHIVED: ['report', '本机比分']
}

Page({
  data: {
    ...account.data, ...ads.data(), adAllowed: false, adBackground: false, navTitle: '创建房间', backButton: true,
    screen: 'setup', online: true, connection: '同步中', busy: false, unresolved: false, scrollTop: 0, scrollTarget: '',
    gameList: variants.cardGames.map(id => ({ id, label: variants.labels[id] })),
    poolList: variants.poolGames.map(id => ({ id, label: variants.labels[id] })),
    variants: rules.groups.map(({ name, sub, ids }) => ({
      key: ids[0], name, sub: ids[0] === 'manual' ? '各自记分' : ids[0] === 'mcr' ? '国标 · 81 个番种' : sub
    })),
    counts: [2, 3, 4, 5, 6, 7, 8], redOptions: [6, 10, 15], baseOptions: [1, 2, 5, 10],
    caps: [3, 4, 5, 0], targets: [3, 5, 7, 9, 0],
    breaks: [{ value: 'winner', label: '胜方开球' }, { value: 'loser', label: '负方开球' }, { value: 'alternate', label: '轮流开球' }],
    kongTypes: ['暗杠', '引杠', '加杠'], quick: [1, 2, 5, 8, 10, 20, 50, 100],
    points: [-5, -2, -1, 1, 2, 5], tiers: [0, 88, 64, 48, 32, 24, 16, 12, 8, 6, 4, 2, 1],
    setup: {}, options: {}, quickSetup: false, choicesOpen: false, code: '', scene: '', room: null, table: null, seatAvatars: {},
    form: null, rule: null, query: '', tier: 0, catalog: [], qr: null, balls: [], selected: 0, customPoints: ''
  },
  ...ads.events,
  ...account.actions,
  ...setup.actions,
  ...online.actions,
  ...entry.actions,
  ...rulePage.actions,
  toggleTheme: theme.toggleTheme,

  onLoad(query) {
    this._names = []
    this._privateKey = 0
    this._scrollTop = 0
    this._query = query
    this.setData({ ...device.header(), quickSetup: variants.isOnlineCardGame(query.game) })
    const target = Object.keys(variants.labels).includes(query.game) ? query.game : 'MAHJONG'
    const online = query.online === '1' || query.view === 'join' || !!query.scene
    const config = setup.initialSetup(target, online, query.view === 'rules' ? setup.storedVariant() : undefined)
    if (online && target === 'EIGHT' && /^[1-9]$|^1[0-9]$|^2[01]$/.test(query.target)) {
      config.options.target = Number(query.target)
      if (['winner', 'loser', 'alternate'].includes(query.breaker)) config.options.rule = query.breaker
    }
    if (online && target === 'SNOOKER' && ['6', '10', '15'].includes(query.reds)) config.options.reds = Number(query.reds)
    this.updateSetup(config, online)
    if (query.scene || query.view === 'join') {
      const scene = invite.scene(query.scene)
      this.setData({ screen: 'join', navTitle: '加入房间', scene })
      if (query.scene && !scene) device.tip('邀请无法识别，请重新扫码或输入房间号')
    } else if (query.view === 'rules') {
      this._standaloneRules = true
      this.openRules()
    } else if (['current', 'report', 'resume'].includes(query.view)) {
      this.setData({ screen: 'loading', navTitle: '同桌记分' })
    }
  },
  onShow() {
    this._visible = true
    if (this.data.adBackground) this.setData({ adBackground: false })
    theme.refresh(this)
    if (this._started) {
      if (this._roomId || this._request) this.restoreOnline()
      else if (this.data.room && this.data.room.local && ['PLAYING', 'REVIEW'].includes(this.data.room.state)) {
        const d = local.current()
        if (!d || this.data.room.roomId !== d.roomId) this.endView('这桌已结束或已换桌')
        else this.accept(d, false)
      }
      return
    }
    this._started = true
    const { view, id } = this._query
    if (view === 'current' && !this.data.scene) this.connect()
    if (view === 'resume') this.resumeLocal()
    if (view === 'report') {
      if (this._query.online === '1' && /^[0-9a-f-]{36}$/.test(id)) {
        this.requirePlayer(async () => {
          try {
            const r = await api.call('GET', '/rooms/' + id)
            if (r.state !== 'FINISHED') return this.watch(id)
            this.accept(r, true)
          } catch (err) { this.endView(err.message) }
        })
      } else {
        const r = local.report(id)
        if (r) this.accept(r, true)
        else this.endView('未找到战报')
      }
    }
  },
  onHide() {
    this._visible = false
    this._codeRequest = null
    if (!this._unloaded && !this.data.adBackground) this.setData({ adBackground: true, qr: null })
    this._adMeasure = null
    avatars.clearRoom(this)
    this.hideBalls()
    this.stopWatch()
    device.awake(false)
  },
  onResize() { this.measureAd() },
  onUnload() { this._unloaded = true; this.onHide() },
  scrolled(e) {
    this._scrollTop = e.detail.scrollTop
    if (this.data.revealing || this.data.balls.length) this.hideBalls()
  },
  resetScroll(to = 0) {
    this.setData({ scrollTop: this._scrollTop || 0 }, () => this.setData({ scrollTop: to }))
    this._scrollTop = to
  },
  viewApplications() {
    this.setData({ scrollTarget: 'room-applications' }, () => this.setData({ scrollTarget: '' }))
  },
  home() { wx.switchTab({ url: '/page/home/index' }) },
  onLoginDismissed() {
    if (this.data.screen === 'loading') device.back()
  },
  again() {
    const { game, capacity, style, variant, options, seats, local } = this.data.room
    this.stopWatch()
    this._roomId = null
    const useLocal = local && variants.supportsLocalRoom(game)
    this._names = useLocal ? seats.map(s => s.nickname) : []
    this.setData({ screen: 'setup', navTitle: '创建房间', room: null, table: null, form: null, receipt: null,
      quickSetup: variants.isOnlineCardGame(game) })
    this.updateSetup({ game, capacity, style, variant, options }, !useLocal)
    this.resetScroll()
  },
  back() {
    const { screen, room, form } = this.data
    this.hideBalls()
    if (this.data.accountPanel) return this.closeAccount()
    if (screen === 'rules') {
      if (this._standaloneRules) return device.back()
      const last = this._beforeRules || { screen: 'setup', navTitle: '创建房间' }
      this.setData({ screen: last.screen, navTitle: last.navTitle, picking: last.screen === 'catalog' }, () => {
        if (last.screen === 'table') this.measureAd()
      })
      if (last.screen === 'catalog') {
        this.setData(this._catalogBackup)
        this.refreshCatalog(form)
      }
      return this.resetScroll(last.pos)
    }
    if (screen === 'catalog' || screen === 'preview') {
      this.setData({ screen: 'entry', navTitle: this.entryTitle(form), picking: false })
      return this.resetScroll(screen === 'catalog' ? this._entryPos : 0)
    }
    if (screen === 'entry' && this._savedHu) {
      this.updateDraft(this._savedHu)
      this._savedHu = null
      return this.setData({ navTitle: '记胡牌' })
    }
    if (screen === 'receipt' && this._receiptFromLog) return this.setData({ screen: 'log', navTitle: '记分明细' })
    if (['entry', 'log', 'receipt', 'manage'].includes(screen)) return this.accept(room, true)
    if (screen === 'review') {
      this.action({ currentTarget: { dataset: { type: 'RESUME' } } })
      return
    }
    if (screen === 'request') return this.home()
    device.back()
  },

  accept(r, force) {
    if (!r || this._unloaded) return
    if (r.applications) r = { ...r, applications: r.applications.map(item => ({
      ...item, tail: item.requestId.slice(-4)
    })) }
    const old = this.data.room
    const changed = !old || old.roomId !== r.roomId
    if (!changed && r.revision < old.revision) return
    const t = view.table(r)
    if (!r.local && api.identity()) this._scope = api.identity().accountScope
    if (changed || old.handNo !== r.handNo || r.state !== 'PLAYING') this.hideBalls()
    const draft = this.data.form
    // 移交房主时，已打开的代记表单不能自动改扣本人的分数。
    const lostPayer = draft && draft.type === 'PAIR' &&
      (draft.from ? !t.payers.some(p => p.seat === draft.from) : t.payers.length < 2)
    const invalidDraft = draft && !changed && (lostPayer || (old.seq !== r.seq &&
      (draft.type !== 'PAIR' || old.epoch !== r.epoch || old.handNo !== r.handNo)))
    const reset = force || changed || old.state !== r.state || invalidDraft || this.data.screen === 'recover'
    const patch = { room: r, table: t, online: !r.local, replayOnline: !!r.local && variants.isOnlineCardGame(r.game) }
    if (changed || r.state !== 'WAITING' || !t.host || !t.inviteValid || !old.invite || old.invite.scene !== r.invite.scene) {
      this.clearInviteCode()
      patch.qr = null
    }
    if (changed) patch.selected = r.mySeat
    const adSlot = ads.roomSlot(r)
    if (changed || adSlot !== this.data.adSlot) {
      Object.assign(patch, ads.data(adSlot))
      // Generating the report must respect a dismissal on this same table.
      if (!changed && this.data.adClosed) patch.adClosed = true
    }
    // A score, undo or return from the entry form can reset the screen without changing rooms.
    if (changed || r.state !== 'PLAYING') patch.adAllowed = false
    if (reset) {
      const [screen, name] = screens[r.state]
      const navTitle = screen === 'table' ? (r.game === 'DRAW' ? '三人分球' : variants.labels[r.game] + '记分') : name
      Object.assign(patch, { screen, navTitle, form: null, preview: null, receipt: null,
        historyItems: t.events, more: !r.local && t.events.length === 30 })
      if (invalidDraft && !this.data.busy) device.tip('同桌已更新，请重新核对')
    } else if (old.revision !== r.revision && (this.data.screen === 'log' || this.data.receipt ||
        (this.data.screen === 'rules' && this._beforeRules && this._beforeRules.screen === 'log'))) {
      // Keep earlier pages while refreshing the latest scores, names and undo permissions.
      const oldest = t.events[t.events.length - 1]
      const continuous = oldest && this.data.historyItems.some(item => item.seq === oldest.seq)
      const earlier = continuous ? this.data.historyItems.filter(item => item.seq < oldest.seq) : []
      if (!continuous) patch.more = !r.local && t.events.length === 30
      patch.historyItems = earlier.length ? view.eventList(r, t.players, t.events.concat(earlier)) : t.events
      if (this.data.receipt) {
        const item = patch.historyItems.find(e => e.seq === this.data.receipt.seq)
        if (item) patch.receipt = view.receipt(r, t, item)
      }
    }
    if (!reset && draft && this.data.screen !== 'receipt') Object.assign(patch, entry.present(r, t, draft))
    if (r.state === 'FINISHED') { this.stopWatch(); this._roomId = null }
    avatars.syncRoom(this, r, (id, seat, version) =>
      api.call('GET', '/rooms/' + id + '/seats/' + seat + '/avatar?version=' + version, undefined, undefined, this._scope))
    this.setData(patch, () => {
      if (reset) this.resetScroll()
      if (this.data.screen === 'table') this.measureAd()
    })
    if (this._visible) device.awake(r.state === 'PLAYING' && require('../../lib/store').preferences().awake)
  },

  action(e) {
    const { type, seat, ticket, target } = e.currentTarget.dataset
    const { room, table } = this.data
    const action = { type }
    if (seat) action.seat = Number(seat)
    if (ticket) action.requestId = ticket
    if (target) action.targetSeq = Number(target)
    if (type === 'FINISH') action.allowPartial = table.remaining > 0
    if (type === 'DEAL') action.round = room.handNo
    const warning = {
      CANCEL: '取消后会释放房间，不保存战报。',
      NEXT: '上一局将锁定，之后不能撤回该局明细。',
      LEAVE: '离开后需重新申请入座。', REMOVE: '这个座位将重新空出。',
      ROTATE_INVITE: '旧邀请和待处理的入座申请将失效。',
      TRANSFER: '将把房主权限交给这位成员。',
      POOL_UNDO: '回到上一步的台面和比分。', REVERSE: '本局最后一笔会按原数撤回。',
      END_DRAW: '所有人的球号会被清除。',
      DEAL: room.handNo ? '本轮号码将清除，重新随机分配。' : ''
    }[type]
    const submit = () => {
      if (!this.data.room || this.data.room.roomId !== room.roomId || this.data.room.seq !== room.seq) return device.tip('牌桌已更新，请再核对')
      return this.send(action)
    }
    if (warning) device.confirm('确认本次操作？', warning, '确认', submit)
    else return submit()
  },
  chooseSeat(e) {
    const { room, table } = this.data
    const seat = Number(e.currentTarget.dataset.seat)
    if (room.game === 'EIGHT') return this.send({ type: 'RACK', seat })
    if (room.game === 'NINE') return this.setData({ selected: seat })
    if (table.cards) return this.openEntry(e)
  },
  strike(e) {
    const { action, value } = e.currentTarget.dataset
    return this.send({ type: 'STRIKE', action, value: Number(value || 0) })
  },
  setPoints(e) { this.setData({ customPoints: e.detail.value }) },
  async points(e) {
    const n = Number(e.currentTarget.dataset.n || this.data.customPoints)
    if (!Number.isInteger(n) || Math.abs(n) > 999 || !n) return device.tip('请输入 1 到 999 的增减分')
    if (await this.send({ type: 'POINTS', seat: this.data.selected, points: n })) this.setData({ customPoints: '' })
  },
  editProfile() {
    this.requirePlayer(() => { if (this._feed) return this._feed.pull(true) }, true)
  },
  manage() { this.hideBalls(); this.setData({ screen: 'manage', navTitle: '房间管理' }); this.resetScroll() },
  log() {
    this.setData({ screen: 'log', navTitle: '记分明细', historyItems: this.data.table.events,
      more: !this.data.room.local && this.data.table.events.length === 30 })
    this.resetScroll()
  },
  async moreItems() {
    if (this.data.busy) return
    const { room, historyItems } = this.data
    if (!room || !historyItems.length) return
    const seq = historyItems[historyItems.length - 1].seq
    this.setData({ busy: true })
    try {
      const items = await api.call('GET', '/rooms/' + room.roomId + '/events?before=' + seq)
      if (this._unloaded || !this.data.room || this.data.room.roomId !== room.roomId || this.data.screen !== 'log') return
      const latest = this.data.historyItems
      if (!latest.length || latest[latest.length - 1].seq !== seq) return
      const history = view.eventList(this.data.room, this.data.table.players, latest.concat(items))
      this.setData({ historyItems: history, more: items.length === 50 })
    } catch (err) { online.reason(err) } finally { this.setData({ busy: false }) }
  },
  receipt(e) {
    const { table, historyItems, screen } = this.data
    const seq = Number(e.currentTarget.dataset.seq)
    const item = table.events.concat(historyItems).find(x => x.seq === seq)
    if (!item || !item.detail.deltas) return
    this._receiptFromLog = screen === 'log'
    this.setData({ screen: 'receipt', navTitle: '这一笔怎么算', receipt: view.receipt(this.data.room, table, item) })
    this.resetScroll()
  },
  measureAd() {
    const { room } = this.data
    if (!wx.createSelectorQuery || !this.canMeasureAd(room)) return
    const q = wx.createSelectorQuery()
    this._adMeasure = q
    q.select('#ad-placeholder').boundingClientRect()
    q.select('#room-footer').boundingClientRect()
    q.exec(rects => {
      if (this._adMeasure !== q) return
      this._adMeasure = null
      if (!this.canMeasureAd(this.data.room) || this.data.room.roomId !== room.roomId ||
        !rects || !rects[0] || !rects[1]) return
      const fits = rects[0].top >= 0 && rects[1].top - rects[0].top >= 120
      if (this.data.adAllowed !== fits) this.setData({ adAllowed: fits })
    })
  },
  canMeasureAd(room) {
    const { screen, adClosed, adUnit, connection, unresolved, accountPanel } = this.data
    return this._visible && room && room.state === 'PLAYING' && room.game !== 'DRAW' &&
      screen === 'table' && adUnit && !adClosed && !accountPanel && !unresolved && connection !== '重连中'
  }
})
