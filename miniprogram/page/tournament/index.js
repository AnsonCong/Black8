const api = require('../../lib/online')
const theme = require('../../lib/theme')
const account = require('../../lib/account')
const device = require('../../lib/device')
const share = require('../../lib/share')
const cups = require('../../lib/cup-store')
const access = require('../../lib/cup-access')
const rules = require('../../lib/tournament')
const editor = require('../../lib/cup-editor')
const matches = require('../../lib/cup-matches')
const signup = require('../../lib/cup-signup')
const contact = require('../../lib/cup-phone')
const poster = require('../../lib/cup-poster')
const ads = require('../../lib/ads')
const cupAds = require('../../lib/cup-ads')

const nav = { overview: '详情', players: '名单', games: '赛程', tree: '晋级图', changes: '记录' }

Page({
  data: { ...account.data, ...access.data, ...editor.data, ...matches.data, ...signup.data, ...contact.data, ...poster.data, ...ads.data(),
    navTitle: '赛事详情', backButton: true, view: 'detail', tab: 'overview', panel: '', tabs: [],
    c: null, error: '', syncError: '', busy: false, loading: false, synced: '', info: null },
  ...account.actions, ...access.actions, ...editor.actions, ...matches.actions, ...signup.actions, ...contact.actions, ...poster.actions,
  ...cupAds.events,
  onLoad(query = {}) {
    this._epoch = 0
    this._delta = 0
    this._visible = false
    this.setData(device.header())
    if (['quick', 'club', 'draft'].includes(query.mode)) {
      this._editorEntry = { mode: query.mode, draft: query.draft }
      this.setData({ cupOnDevice: query.mode === 'quick',
        navTitle: { quick: '朋友快赛', club: '球房办赛', draft: '赛事草稿' }[query.mode] })
      return
    }
    this._local = /^q-[0-9a-f-]{36}$/.test(query.quick)
    this._id = this._local ? query.quick : /^[a-f0-9-]{36}$/.test(query.id) ? query.id : ''
    this._invite = cups.scene(query.scene) || (/^\d{6}$/.test(query.code) ? query.code : '')
    this._report = query.report === '1'
    this._reviewEntry = !!this._id && !this._local && !this._invite
    if (this._local || this._invite || this._report) {
      this.setData({ cupOnDevice: this._local, navTitle: this._local ? '本机快赛' : this._invite ? '赛事邀请' : '赛事回顾' })
    }
    if (!this._id && !this._invite) this.setData({ error: '赛事入口无效，请检查赛事号或重新扫码' })
  },
  onShow() {
    theme.refresh(this)
    this._visible = true
    this.checkCupAccess()
  },
  onCupReady() {
    cupAds.enter(this)
    if (this.data.view !== 'detail' || this.data.panel || this.data.accountPanel || this.data.busy) return
    if (this._editorEntry && !this._id) return this.editor(this._editorEntry.mode, this._editorEntry.draft)
    return this.pull(true)
  },
  onHide() {
    this._visible = false
    this._cupEntry = null
    this._phoneRequest = null
    this.stop()
    if (this.data.panel === 'phone') this.close()
  },
  onUnload() {
    this._unloaded = true
    this._phoneRequest = null
    poster.dispose(this)
    this._ticket = this._draw = this._cup = null
    this.stop()
  },
  stop() {
    cupAds.pause(this)
    this._epoch++
    clearTimeout(this._timer)
    clearInterval(this._ticks)
    this._ticks = null
  },
  onPullDownRefresh() {
    const canRefresh = this.data.view === 'detail' && !this.data.panel && !this.data.accountPanel && !this.data.busy
    Promise.resolve(canRefresh && this.pull(true)).finally(() => wx.stopPullDownRefresh())
  },
  clearPrivate() {
    this.stop()
    poster.dispose(this)
    cupAds.reset(this)
    this._scope = this._ticket = this._draw = this._cup = this._cachedQR = null
    this._phoneRequest = null
    this.setData({ ...editor.data, ...signup.data, ...contact.data, ...matches.data, ...poster.data, c: null, info: null,
      panel: '', tab: 'overview', view: 'detail', loading: false, error: '', syncError: '', navTitle: '赛事详情' })
  },
  watch() {
    clearTimeout(this._timer)
    if (this._unloaded || !this._visible || this.data.cupAccess !== 'open' || this.data.view !== 'detail' || this.data.panel || this.data.accountPanel) return
    const cup = this._cup
    if (this._ticks && (!cup || !cup.games.some(m => m.started && !m.winner))) {
      clearInterval(this._ticks)
      this._ticks = null
    }
    if (!this._local && cup && cup.phase !== 'DONE') {
      this._timer = setTimeout(() => this.pull(false), this.data.syncError ? 20000 : cup.phase === 'OPEN' ? 12000 : 8000)
    }
    if (!this._ticks && cup && cup.games.some(m => m.started && !m.winner)) {
      this._ticks = setInterval(() => this.tick(), 1000)
    }
  },
  tick() {
    const { matchList, tab, c } = this.data
    if (!this._visible || this.data.panel || tab !== 'games' || !c) return
    const now = Date.now() + this._delta
    const current = matchList.map(m => m.started && !m.winner ? { ...m, clock: rules.clockText(m, now) } : m)
    this.setData({ matchList: current })
  },
  async pull(force = false, patch = {}) {
    if (this.data.cupAccess !== 'open' || (!this._id && !this._invite) || this._unloaded) return
    clearTimeout(this._timer)
    const epoch = ++this._epoch
    if (!this._cup) this.setData({ loading: true, error: '' })
    try {
      if (this._local) {
        const c = cups.find(this._id)
        if (!c) throw api.issue('这场快赛已从本机移除', 'NOT_FOUND')
        return this.present(c, patch)
      }
      const body = {}
      if (this._id) body.id = this._id
      if (this._invite) body.invite = this._invite
      if (!force && this._cup) body.revision = this._cup.revision
      const c = await api.discover('POST', '/discover/cup', body)
      if (epoch !== this._epoch || this._unloaded) return
      this._delta = c.now - Date.now()
      if (!c.unchanged) {
        this._id = c.id
        if (!c.published && !c.owner && !c.me) this._invite = c.scene
        this.present(c, patch)
      } else {
        const last = this._cup
        if ((last.confirmUntil && last.now < last.confirmUntil && c.now >= last.confirmUntil) ||
            (last.deadline && last.canJoin && c.now >= Date.parse(last.deadline + ':00+08:00'))) {
          this.present({ ...last, now: c.now, canJoin: last.canJoin && (!last.deadline || c.now < Date.parse(last.deadline + ':00+08:00')) })
        }
        this.setData({ syncError: '', synced: rules.timeOf(c.now) })
      }
    } catch (err) {
      if (epoch !== this._epoch || this._unloaded) return
      if (this.lostCupAccess(err)) return
      if (['NOT_FOUND', 'CLOSED'].includes(err.code)) {
        this.clearPrivate()
        this.setData({ loading: false, error: err.code === 'NOT_FOUND' ? '赛事已取消、不再公开或入口已失效' : err.message })
      } else if (this._cup) {
        cupAds.reset(this)
        this.setData({ syncError: '暂未同步，当前显示上次结果' })
      }
      else this.setData({ error: err.message })
    } finally {
      if (epoch === this._epoch && !this._unloaded) {
        this.setData({ loading: false })
        this.watch()
      }
    }
  },
  retry() { return this.pull(true) },
  present(cup, patch = {}) {
    if (this._unloaded) return
    const firstLoad = !this._cup
    // 赛中同步到完赛、主办方预览或扫码进入不视为主动回顾。
    this._reviewEntry = this._reviewEntry && cup.phase === 'DONE' && !cup.owner && !cup.local
    const finished = this._cup && this._cup.phase !== 'DONE' && cup.phase === 'DONE'
    this._cup = cup
    const c = rules.describe(cup, Date.now() + this._delta)
    const tabs = ['overview']
    if (c.owner && !c.local) tabs.push('players')
    if (c.games.length) tabs.push('games', 'tree')
    if (c.owner && c.changes.length) tabs.push('changes')
    const preferred = c.nextGame || c.games.find(g => !g.winner && !g.bye)
    const requested = patch.round == null ? this.data.round : patch.round
    const round = c.rounds[requested - 1] ? requested : preferred ? preferred.round : c.rounds.length
    const current = c.rounds[round - 1]
    const target = finished ? 'overview' : patch.tab || (firstLoad && c.phase === 'LIVE' ? 'games' : this.data.tab)
    const { games, rounds, changes, players, active, ...info } = c
    this.setData({ ...patch, c, info, milestones: editor.milestones(c), tab: tabs.includes(target) ? target : 'overview', round,
      tabs: tabs.map(key => ({ key, title: nav[key] })), matchList: current ? current.list : [],
      view: 'detail', panel: '', error: '', syncError: '', loading: false,
      navTitle: c.local ? '朋友快赛' : this._report ? '赛事回顾' : c.owner ? '我的赛事' : '赛事详情',
      synced: c.local ? '仅此设备' : rules.timeOf(c.now) }, () => cupAds.observe(this, 'cupReview'))
    this.watch()
    if (finished && wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  async execute(action, patch = {}) {
    if (this.data.cupAccess !== 'open' || this.data.busy || this._unloaded || !this._cup) return
    const c = this._cup
    this.stop()
    this.setData({ busy: true, error: '' })
    try {
      if (c.local) {
        this.present(cups.change(c, action), patch)
      } else {
        const body = { ...action }
        if (!['JOIN', 'REPLY', 'CONTACT', 'WITHDRAW'].includes(action.type)) body.revision = c.revision
        await cups.write(this, c.id, body)
        if (this._unloaded) return
        if (['REPLY', 'CHECK', 'PHONE_YES', 'WITHDRAW', 'ASK', 'DRAW', 'JOIN', 'CANCEL'].includes(action.type)) cups.updateBadge()
        if (action.type === 'CANCEL' || (!c.published && !c.owner && action.type === 'WITHDRAW')) {
          device.tip(action.type === 'CANCEL' ? '赛事已取消' : '已取消报名')
          return device.back()
        }
        this.setData({ view: 'detail', panel: '', names: '', line: '', consent: false, error: '', ...patch })
        await this.pull(true, patch)
        if (action.type === 'JOIN' && this._cup) device.tip(this.data.c.self && this.data.c.self.state === 'WAIT' ? '已加入候补' : '报名成功')
        if (action.type === 'REPLY') device.tip(action.yes ? '已确认参赛' : '已退出赛事')
      }
      this._draw = null
      this._cachedQR = null
      this.setData({ candidates: [], schedules: [], first: [], qr: null, posterPath: '' })
    } catch (err) {
      if (this._unloaded) return
      if (err.code === 'STALE' || err.code === 'CONFLICT') {
        this.close(false)
        this.setData({ view: 'detail' })
        await this.pull(true)
        device.tip('赛事已变化，请核对最新结果')
      } else this.failure(err)
    } finally {
      if (!this._unloaded) { this.setData({ busy: false }); this.watch() }
    }
  },
  failure(err) {
    if (this._unloaded || this.lostCupAccess(err)) return
    const text = err.code === 'NETWORK' ? '未收到回执，请检查网络后重试同一操作' : err.message || '操作失败，请重试'
    this.setData({ error: text })
    device.tip(text)
  },
  guard(fn) {
    try { return fn() } catch (err) { this.failure(err) }
  },
  input(e) {
    const field = e.currentTarget.dataset.field
    const extra = field === 'line' ? { consent: false } : {}
    this.setData({ [field]: e.detail.value, error: '', ...extra })
  },
  consentChanged(e) { this.setData({ consent: e.detail.value.includes('agree'), error: '' }) },
  chooseTab(e) {
    if (e.currentTarget.dataset.tab !== this.data.tab) cupAds.reset(this)
    this.setData({ tab: e.currentTarget.dataset.tab, error: '' }, () => cupAds.observe(this, 'cupReview'))
    this.tick()
  },
  jumpRound(e) {
    const round = Number(e.currentTarget.dataset.round)
    const matches = this.data.c.rounds[round - 1].list
    const match = matches.find(m => m.mine) || matches.find(m => !m.bye && !m.winner) || matches[0]
    this.setData({ treeTarget: '' }, () => this.setData({ treeTarget: 'game-' + match.no }))
  },
  toView(view, navTitle, patch = {}) {
    this.stop()
    this.setData({ view, navTitle, error: '', panel: '', ...patch })
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  close(refresh = true) {
    if (this.data.busy && refresh !== false) return
    if (this.data.panel === 'poster') poster.dispose(this)
    this._phoneRequest = null
    this._ticket = null
    this.setData({ ...poster.data, ...contact.data, panel: '', error: '', line: '', consent: false, candidates: [], m: null, names: '' },
      () => cupAds.observe(this, 'cupReview'))
    if (refresh && this._visible && this._cup && !this.data.busy) this.watch()
  },
  back() {
    if (this.data.busy) return
    if (this.data.panel) return this.close()
    if (this.data.view === 'preview' || (this.data.view === 'draw' && !this._cup))
      return this.toView('edit', this.data.quick ? '朋友快赛' : '球房办赛')
    if (['plan', 'draw'].includes(this.data.view)) {
      this._draw = null
      this.toView('detail', this._local ? '朋友快赛' : '我的赛事')
      return this.pull(true)
    }
    if (getCurrentPages().length > 1) wx.navigateBack()
    else wx.switchTab({ url: cups.tab })
  },
  onShareAppMessage(e) {
    const invite = e && e.from === 'button' && e.target && e.target.dataset && e.target.dataset.kind === 'event'
    if (this.data.cupAccess === 'open' && invite && this.data.view === 'detail') return cups.invitation(this._cup)
    return share.card()
  }
})
