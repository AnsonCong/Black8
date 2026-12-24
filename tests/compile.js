// 用微信开发者工具自带的编译器检查所有路由，并执行模板检查绑定和广告边界。
// 非默认安装目录可通过 WX_COMPILER_DIR 指定 wcc、wcsc 所在目录。
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { root, launch, mockDevice, tap, chooseAgreements } = require('./helpers')
const game = require('../miniprogram/lib/game')
const store = require('../miniprogram/lib/store')
const app = require('../miniprogram/app.json')

const resources = '/Applications/wechatwebdevtools.app/Contents/Resources'
const dir = process.env.WX_COMPILER_DIR || ['app.asar.unpacked', 'package.nw']
  .map(folder => path.join(resources, folder, 'node_modules/wcc-exec'))
  .find(folder => fs.existsSync(path.join(folder, 'wcc')) && fs.existsSync(path.join(folder, 'wcsc'))) || ''

function compile(name, args) {
  const file = path.join(dir, process.platform === 'win32' ? name + '.exe' : name)
  assert.ok(fs.existsSync(file), '请用 WX_COMPILER_DIR 指定微信开发者工具的 wcc-exec 目录')
  return execFileSync(file, args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
}

const templates = app.pages.map(page => './' + page + '.wxml')
const shared = fs.readdirSync(path.join(root, 'ui')).filter(file => file.endsWith('.wxml'))
const source = compile('wcc', templates.concat(shared.map(file => './ui/' + file)))
const sharedStyles = fs.readdirSync(path.join(root, 'ui')).filter(file => file.endsWith('.wxss'))
const sheets = ['./app.wxss', ...app.pages.map(page => './' + page + '.wxss'),
  ...sharedStyles.map(file => './ui/' + file)]
compile('wcsc', ['-pc', String(sheets.length), ...sheets])
// 直接调用 bindtap 无法发现透明边框挡住相邻按钮的情况。
assert.doesNotMatch(fs.readFileSync(path.join(root, 'page/room/index.wxss'), 'utf8'),
  /\.tools\s+\.menu\s*\{[^}]*position\s*:\s*static\b/, '房间菜单的绝对定位边框会挡住规则入口')
// hover-class 只影响按压，不能覆盖微信给 disabled 按钮单独添加的灰底。
const sharedStyle = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8')
const disabledRule = sharedStyle.match(/button\[disabled\]\s*\{([^}]+)\}/)?.[1] || ''
assert.match(disabledRule, /background-color:\s*var\(--disabled-bg,\s*transparent\)\s*!important/)
assert.match(disabledRule, /color:\s*var\(--disabled-ink,\s*inherit\)\s*!important/)
const errors = []
const warn = (...args) => errors.push(args.join(' '))
const context = { window: {}, console: { warn, log: warn, error: warn } }
vm.runInNewContext(source, context, { timeout: 5000 })
const asset = name => assert.ok(fs.existsSync(path.join(root, name)), '缺失资源 ' + name)
const label = node => typeof node === 'string' ? node : (node.children || []).map(label).join('')
for (const tab of app.tabBar.list) {
  assert.ok(app.pages.includes(tab.pagePath))
  asset(tab.iconPath)
  asset(tab.selectedIconPath)
}
let assertions = 0
mockDevice()
const sample = game.play(game.create('eight'), { type: 'rack', n: 1, p: 1 }, 1000)
const sampleResult = store.finish(sample, 2000)

for (const route of app.pages) {
  const page = launch(route, { id: sampleResult.id })
  const render = context.$gwx('./' + route + '.wxml')
  const check = (expectedAds = 0, expectedVisible = expectedAds) => {
    const tree = render(page.data)
    assert.ok(tree.children.length, '空白页面 ' + route)
    let ads = 0
    let visibleAds = 0
    let eventCards = 0
    let sawPodium = false
    let sawPersonalPath = false
    let genericFound = false
    const controls = []
    const agreements = []
    const noticeLinks = []
    let accountBusyStyle = false
    const revealed = []
    let masked = 0
    let buttons = 0
    let wideUndo = 0
    function visit(node, inDisplay = false, inButton = false, hidden = false) {
      if (!node || typeof node !== 'object') return
      const attrs = node.attr || {}
      hidden = hidden || !!attrs.hidden
      if (node.tag === 'wx-button' && !hidden) controls.push(node)
      if (node.tag === 'wx-checkbox' && !hidden) agreements.push(attrs)
      if (node.tag === 'wx-label' && page.data.accountPanel === 'notice') {
        assert.doesNotMatch(label(node), /《.*》/, '打开协议不能顺带勾选')
      }
      if (node.tag === 'wx-button' && attrs['data-game'] === 'GENERIC') genericFound = true
      const classes = String(attrs.class || '').split(/\s+/)
      if (classes.includes('account-busy')) accountBusyStyle = true
      if (classes.includes('notice-line') || classes.includes('notice-foot')) {
        noticeLinks.push(...node.children.filter(n => n.tag === 'wx-button'))
      }
      if (node.tag === 'wx-button') {
        const art = classes.some(name => ['variant-pick', 'pool-game', 'ball-key'].includes(name))
        const disabledUndo = classes.includes('wide-undo') && attrs.disabled
        assert.equal(attrs.hoverClass, disabledUndo ? 'none' : art ? 'image-pressed' : 'tap-pressed',
          route + ' 按压态不能引入微信默认底色 ' + attrs.class)
      }
      if (classes.includes('event')) eventCards++
      if (classes.includes('podium')) sawPodium = true
      if (node.tag === 'wx-button' && attrs['data-tab'] === 'tree' && label(node).includes('完整晋级图')) sawPersonalPath = true
      if (classes.includes('wide-undo')) {
        wideUndo++
        assert.equal(attrs.bindtap, 'undo')
        assert.equal(!!attrs.disabled, !page.data.canUndo, '横屏撤销状态必须与可撤回记录一致')
      }
      inDisplay = inDisplay || classes.includes('peek')
      inButton = inButton || node.tag === 'wx-button' || classes.includes('touch-area')
      if (classes.includes('touch-area')) {
        buttons++
        assert.equal(inDisplay, false, '看球按钮不应覆盖球号')
      }
      if (classes.includes('ball-back')) masked++
      if (classes.includes('revealed-ball')) {
        assert.ok(inDisplay && !inButton, '号码只能出现在独立看球区')
        revealed.push(attrs.src)
      }
      if (node.tag === 'wx-image' && classes.includes('qrcode')) {
        assert.equal(attrs.src, page.data.qr.src)
        assert.match(attrs.src, /^data:image\/(gif|png|jpeg);base64,/)
        assert.equal(attrs.binderror, 'codeError')
      } else if (node.tag === 'wx-image' && classes.includes('poster-preview')) {
        assert.equal(route, 'page/tournament/index')
        assert.equal(attrs.src, page.data.posterPath)
        if (page.data.posterKind === 'preview') {
          assert.equal(attrs.bindtap, undefined)
          assert.ok(!attrs.showMenuByLongpress)
        } else {
          assert.equal(attrs.bindtap, 'viewPoster')
          assert.ok(Object.hasOwn(attrs, 'showMenuByLongpress'))
        }
      } else if (node.tag === 'wx-image') asset(attrs.src)
      if (node.tag === 'wx-ad-custom') {
        ads++
        if (!hidden) visibleAds++
        assert.equal(inButton, false, '广告不嵌入可点击按钮')
        if (route === 'page/events/index') {
          assert.equal(eventCards, 3)
          assert.equal(page.data.section, 'hall')
        }
        if (route === 'page/tournament/index') {
          assert.ok(sawPodium)
          if (page.data.c.me && page.data.c.self.state === 'IN') assert.ok(sawPersonalPath)
        }
        if (route === 'page/home/index') assert.ok(genericFound, '首页广告必须在通用记分入口之后')
        assert.match(attrs.unitId, /^adunit-[0-9a-f]{16}$/)
        assert.equal(attrs.unitId, page.data.adUnit, route + ' 广告位与当前页面不一致')
        const scoring = ['page/chinese8ball/index', 'page/chase9ball/index', 'page/snooker/index', 'page/rotation/index'].includes(route) ||
          (route === 'page/room/index' && page.data.room.state === 'PLAYING')
        assert.equal(attrs.adIntervals, scoring && !hidden ? 120 : undefined, route + ' 刷新间隔不正确')
        if (!scoring) assert.ok(!Object.hasOwn(attrs, 'adIntervals'), route + ' 静态广告不应传刷新参数')
        assert.equal(attrs.bindload, 'adLoad')
        assert.equal(attrs.binderror, 'adError')
        assert.equal(attrs.bindclose, 'adClose')
      }
      for (const [attr, handler] of Object.entries(attrs)) {
        if (/^(bind|catch)/.test(attr)) {
          assert.equal(typeof page[handler], 'function', route + ' 缺失事件处理 ' + handler)
        }
      }
      for (const child of node.children || []) visit(child, inDisplay, inButton, hidden)
    }
    visit(tree)
    if (route === 'page/tournament/index' && page.data.panel === 'phone') {
      const dial = controls.filter(n => n.attr.bindtap === 'dial')
      assert.equal(dial.length, 1)
      const { checking, maskedPhone } = page.data
      assert.equal(!!dial[0].attr.disabled, checking || !maskedPhone)
      assert.equal(!!dial[0].attr.loading, checking && !!maskedPhone)
      assert.ok(label(tree).includes(maskedPhone || '正在获取号码'))
      assert.doesNotMatch(JSON.stringify(tree), /13912348901|private-dial-ticket/)
    }
    if (route === 'page/result/index' && page.data.info) {
      assert.ok(controls.some(n => n.attr.openType === 'share' && n.attr['data-kind'] === 'report'))
    }
    if (page.data.accountPanel) {
      assert.equal(accountBusyStyle, page.data.accountBusy)
      assert.ok(!controls.some(n => n.attr.bindtap === 'signIn' && n.attr.loading), '弹窗背后的登录入口不应同时转圈')
    }
    if (page.data.accountPanel === 'notice') {
      for (const binding of ['openPrivacy', 'openTerms', 'dataCenter', 'allowLogin', 'closeAccount']) {
        assert.ok(controls.some(n => n.attr.bindtap === binding), binding)
      }
      assert.deepEqual(agreements.map(a => [a.value, !!a.checked]), [
        ['terms', page.data.termsAccepted], ['privacy', page.data.privacyAccepted]
      ])
      const login = controls.find(n => n.attr.bindtap === 'allowLogin')
      const connecting = page.data.accountConnecting
      const reject = controls.find(n => n.attr.bindtap === 'closeAccount' && label(n).includes(connecting ? '取消连接' : '不同意'))
      assert.deepEqual(noticeLinks.map(n => n.attr.bindtap), ['openTerms', 'openPrivacy', 'dataCenter'])
      for (const node of [...noticeLinks.map(n => n.attr), ...agreements]) {
        assert.equal(!!node.disabled, page.data.accountBusy, '仅登录请求期间锁定协议控件')
      }
      assert.equal(label(login), connecting ? '连接中' : page.data.accountBusy ? '登录中' : '微信登录')
      assert.equal(!!login.attr.loading, page.data.accountBusy)
      assert.equal(!!login.attr.disabled, page.data.accountBusy || !page.data.termsAccepted || !page.data.privacyAccepted)
      assert.ok(reject)
      assert.equal(!!reject.attr.disabled, page.data.accountBusy && !connecting)
      assert.doesNotMatch(label(tree), /同意并使用微信登录/)
    }
    if (route === 'page/home/index' || page.data.screen === 'join') {
      assert.equal(controls.filter(n => n.attr.bindtap === 'scanInvite').length, 1, '扫码入口必须可见')
    }
    if (route === 'page/home/index') {
      for (const game of ['MAHJONG', 'POKER']) {
        const entry = controls.filter(n => n.attr['data-game'] === game)
        assert.equal(entry.length, 1)
        assert.equal(entry[0].attr.bindtap, 'room')
        assert.equal(entry[0].attr['data-online'], '1')
        assert.match(label(entry[0]), /联机/)
      }
    }
    if (route === 'page/room/index') {
      const { screen, table, room, accountBusy, code, busy, unresolved, connection, scene } = page.data
      if (screen === 'setup') {
        const { setup, quickSetup, online } = page.data
        const create = controls.find(n => n.attr.bindtap === 'create')
        assert.equal(!!create.attr.disabled, !!(busy || accountBusy || unresolved))
        assert.equal(controls.filter(n => n.attr['data-cmd'] === 'channel').length, setup.game === 'GENERIC' ? 2 : 0)
        assert.equal(controls.filter(n => n.attr['data-cmd'] === 'style').length, setup.game === 'GENERIC' ? 2 : 0)
        if (setup.game === 'MAHJONG' || setup.game === 'POKER') {
          assert.equal(online, true)
          assert.equal(setup.style, 'SELF')
          assert.ok(!controls.some(n => /本机记分|多人同步/.test(label(n))))
          assert.doesNotMatch(label(tree), /玩家称呼|调整麻将玩法|调整人数|收起设置|房主统一记分|记分方式/)
          assert.ok(!controls.some(n => n.attr['data-cmd'] === 'settings'))
          assert.match(label(create), /创建房间/)
          if (quickSetup) assert.ok(!controls.some(n => n.attr.bindtap === 'changeGame'))
          if (setup.game === 'MAHJONG') {
            assert.ok(!controls.some(n => n.attr['data-cmd'] === 'capacity'))
            const tiles = controls.filter(n => n.attr.class?.includes('variant-pick'))
            assert.equal(tiles.length, 4)
            for (const [i, name] of ['上海麻将', '四川麻将', '国际标准麻将', '自定义记分'].entries()) {
              const selected = page.data.options.group === i
              assert.ok(label(tiles[i]).includes(name))
              assert.equal(tiles[i].attr.class.includes('selected'), selected)
              assert.equal(tiles[i].attr.bindtap, 'chooseVariant')
              assert.equal(tiles[i].attr['data-id'], selected ? setup.variant : page.data.variants[i].key)
            }
            assert.match(label(tiles[3]), /各自记分/)
            const subtypes = controls.filter(n => n.attr.bindtap === 'chooseVariant' && !tiles.includes(n))
            const choices = page.data.options.choices
            assert.deepEqual(subtypes.map(n => n.attr['data-id']), choices.length > 1 ? choices.map(c => c.id) : [])
            assert.equal(controls.filter(n => n.attr.bindtap === 'openRules').length, 1)
            assert.equal(controls.some(n => n.attr['data-cmd'] === 'expand'), setup.variant === 'battle')
          } else {
            assert.match(label(tree), /各自记分/)
            assert.ok(label(tree).includes(setup.capacity + ' 人联机'))
            const counts = controls.filter(n => n.attr['data-cmd'] === 'capacity')
            assert.deepEqual(counts.map(n => n.attr['data-value']), [2, 3, 4, 5, 6, 7, 8])
            for (const option of counts) {
              const value = option.attr['data-value']
              assert.equal(option.attr.bindtap, 'adjust')
              assert.equal(option.attr.class.includes('chosen'), value === setup.capacity)
              assert.equal(option.attr.ariaLabel, value + ' 人' + (value === setup.capacity ? '，已选中' : ''))
            }
          }
        }
      }
      if (screen === 'lobby' && table.host && table.inviteValid) {
        assert.ok(controls.some(n => n.attr.openType === 'share' && n.attr['data-kind'] === 'invite'))
      }
      if (screen === 'join') {
        const join = controls.find(n => n.attr.bindtap === 'join')
        assert.equal(!!join.attr.disabled, !!(busy || accountBusy || unresolved || (!scene && code.length !== 6)))
      }
      if (screen === 'table' && table.cards) {
        const action = type => controls.find(n => n.attr['data-type'] === type)
        const locked = busy || unresolved || connection === '重连中'
        const undo = action('REVERSE')
        assert.equal(!!undo, table.host || table.canUndo)
        if (undo) {
          assert.equal(!!undo.attr.disabled, !table.canUndo || locked)
          if (table.canUndo) assert.equal(undo.attr['data-target'], table.last.seq)
        }
        assert.equal(!!action('CANCEL'), table.host && !room.hasScore)
        assert.equal(!!action('VECTOR'), table.host && table.smart)
        assert.equal(!!action('KONG'), table.canEnter && table.canKong)
        assert.equal(!!action('NEXT'), table.host)
        if (table.host) assert.equal(!!action('NEXT').attr.disabled, !table.canNext || locked)
        const primary = controls.find(n => n.attr.class === (table.canEnter ? 'record-hand' : 'hand-log'))
        assert.equal(primary.attr.bindtap, table.canEnter ? 'openEntry' : 'log')
        assert.equal(label(primary).trim(), !table.canEnter ? '本局明细' : table.smart ? '记胡牌' : '记一笔')
        const end = controls.filter(n => n.attr['data-type'] === 'REVIEW')
        assert.equal(end.length, table.host && room.hasScore ? 1 : 0)
        if (end.length) {
          assert.equal(end[0].attr.class, 'end-match')
          assert.equal(end[0].attr.bindtap, 'action')
          assert.equal(label(end[0]).trim(), '结束对局')
          assert.equal(!!end[0].attr.disabled, locked)
        }
      }
    }
    if (page.data.mode === 'eight') assert.equal(wideUndo, page.data.wide ? 1 : 0)
    if (page.distributeBalls && page.data.dealt) {
      assert.equal(buttons, 3)
      assert.equal(masked, page.data.revealed < 0 ? 5 : 0)
      assert.deepEqual(revealed, page.data.visibleBalls.map(n => '/assets/balls/' + n + '.png'))
    }
    assert.equal(ads, expectedAds, route + ' 广告数量不符合预期')
    assert.equal(visibleAds, expectedVisible, route + ' 广告位可见状态不符合预期')
    assert.deepEqual(errors, [])
    assertions++
    return controls
  }
  try {
    if (page.requirePlayer) {
      const adCount = ['page/history/index', 'page/device/index'].includes(route) ? 1 : 0
      page.setData({ accountPanel: 'notice' })
      check(adCount, 0)
      for (const values of [['terms'], ['privacy'], ['privacy', 'terms'], []]) {
        chooseAgreements(page, ...values)
        check(adCount, 0)
      }
      const originalNight = page.data.night
      for (const night of [false, true]) {
        page.setData({ night, accountPanel: 'notice', accountBusy: true, termsAccepted: true, privacyAccepted: true })
        check(adCount, 0)
        page.setData({ accountConnecting: true })
        check(adCount, 0)
        page.setData({ accountBusy: false, accountConnecting: false, accountError: '登录失败，请重试' })
        check(adCount, 0)
        page.setData({ accountPanel: 'name', accountBusy: true, accountError: '' })
        const save = check(adCount, 0).find(n => n.attr.formType === 'submit')
        assert.ok(save.attr.disabled && save.attr.loading && label(save) === '保存中')
      }
      page.setData({ night: originalNight, accountPanel: 'notice', accountBusy: false })
      page.closeAccount()
      if (route === 'page/me/index') {
        for (const night of [false, true]) {
          page.setData({ night, restoring: true })
          const busy = check().find(n => n.attr.bindtap === 'signIn')
          assert.ok(busy.attr.loading && busy.attr.disabled && label(busy) === '正在恢复登录')
          page.setData({ restoring: false, message: '联机服务暂未就绪（H503）' })
          const retry = check().find(n => n.attr.bindtap === 'signIn')
          assert.ok(!retry.attr.loading && !retry.attr.disabled && label(retry) === '重新连接')
        }
        page.setData({ night: originalNight, message: '' })
      }
    }
    if (['page/tournament/index', 'page/events/index', 'page/history/index', 'page/insights/index'].includes(route)) {
      require('./cup-templates')(page, route, check)
      continue
    }
    if (route === 'page/rotation/index') {
      for (const value of page.data.sizes) {
        page.choose(tap({ field: 'size', value }))
        check()
      }
      page.start()
      check()
      page.setData({ spaceForAd: true })
      check(1)
      page.onHide()
      check(1, 0)
      page.onShow()
      page.win(tap({ id: 0, count: 0 }))
      check()
      page.setData({ spaceForAd: true })
      check(1)
      page.rank()
      check(1, 0)
      page.back()
      check()
      page.finish()
      check()
      page.back()
      page.history()
      check()
      page.readReport(tap({ index: 0 }))
      check()
      page.again()
      check()
      continue
    }
    if (route === 'page/calculator/index') {
      for (const type of page.data.types) {
        page.choose(tap({ id: type.id }))
        const checkEditor = () => check(page.data.seenResult ? 1 : 0, 0)
        checkEditor()
        if (page.data.table.canKong) {
          page.preKong()
          checkEditor()
          page.back()
        }
        if (type.id === 'mcr') {
          page.showCatalog()
          checkEditor()
          page.changeEntry(tap({ cmd: 'flag', value: '清一色' }))
          page.back()
        }
        if (type.id === 'qing') page.changeEntry(tap({ cmd: 'flag', value: '碰碰胡' }))
        page.openRules()
        for (const index of [0, 1, 2]) {
          page.setRuleTab(tap({ index }))
          checkEditor()
        }
        page.back()
        page.details()
        assert.equal(page.data.screen, 'preview', type.id)
        check(1)
        page.onHide()
        check(1, 0)
        page.onShow()
        page.clear()
        checkEditor()
      }
      page.adClose()
      page.details()
      check()
      continue
    }
    if (route === 'page/privacy/index') {
      const policyControls = check(0)
      for (const handler of ['openTerms', 'openPrivacy']) assert.ok(policyControls.some(n => n.attr.bindtap === handler))
      page.setData({ termsPage: true })
      assert.ok(check(0).some(n => n.attr.bindtap === 'back' && label(n) === '返回上一页'))
      assert.match(label(render(page.data)), /本机记分无需登录/)
      page.setData({ termsPage: false })
      page.setData({ signedIn: true, nickname: '青竹', active: true, error: '请先结束当前对局' })
      check(0)
      page.setData({ night: true, busy: 'HISTORY', active: false, error: '' })
      check(0)
      page.setData({ busy: '', signedIn: false, done: '已注销小程序账号' })
      check(0)
      page.setData({ signedIn: true, legacy: true, done: '' })
      assert.ok(!check(0).some(n => n.attr.bindtap === 'confirmErase'))
      continue
    }
    if (route === 'page/home/index' || route === 'page/me/index' || route === 'page/room/index') {
      const home = route === 'page/home/index'
      check(home ? 1 : 0)
      page.toggleTheme()
      check(home ? 1 : 0)
      page.toggleTheme()
      assert.equal(page.onShareAppMessage().path, '/page/home/index')
      if (home) {
        for (const handler of ['rotation', 'calculator']) {
          assert.ok(check(1).some(n => n.attr.bindtap === handler))
        }
        page.setData({ active: 'sample', localName: '通用' })
        check(1)
        page.adError({ detail: { errCode: 1004 } })
        check(1, 0)
        page.adLoad()
        check(1)
        page.adClose()
        page.onHide()
        page.onShow()
        check()
        page.setData({ adClosed: false, adUnit: '' })
        check()
      }
      if (route === 'page/me/index') {
        page.setData({ accountPanel: 'notice' })
        check()
        page.setData({ accountPanel: 'name' })
        check()
        page.setData({ canChooseAvatar: true, profileAvatar: '/assets/balls/1.png', avatarChange: 'replace' })
        check()
        page.setData({ profileAvatar: '', avatarChange: 'remove' })
        check()
        page.setData({ accountPanel: '', me: { nickname: '青竹', avatar: '/assets/balls/1.png' } })
        check()
      }
      if (route === 'page/room/index') require('./room-templates')(page, check)
      continue
    }
    check(1)
    page.toggleTheme()
    check(1)
    page.toggleTheme()
    const share = page.onShareAppMessage()
    assert.ok(app.pages.includes(share.path.slice(1)), '无效的分享路径 ' + share.path)
    if (share.imageUrl) asset(share.imageUrl)
    if (page.data.mode) {
      page.onHide()
      check(1, 0)
      page.onShow()
      check(1)
      page.adError({ detail: { errCode: 1004 } })
      check(1, 0)
      page.adLoad()
      check(1)
      page.openSettings()
      check(1, 0)
      page.closePanel()
      page.editName(tap({ index: 0 }))
      check(1, 0)
      page.closePanel()
      if (page.data.mode === 'eight') {
        page.drawFirst()
        check(1)
        page.toggleWide()
        assert.equal(page.data.canUndo, false)
        check()
        page.score(tap({ index: 0, delta: 1 }))
        assert.equal(page.data.canUndo, true)
        check()
        page.undo()
        assert.equal(page.data.canUndo, false)
        assert.deepEqual(page.data.board.scores, [0, 0])
        check()
        page.toggleWide()
        page.score(tap({ index: 0, delta: 1 }))
      } else if (page.data.mode === 'nine') {
        page.changeSize(tap({ value: 4 }))
        page.score(tap({ value: 5 }))
      } else {
        page.strike(tap({ type: 'start', value: 0 }))
        page.strike(tap({ type: 'pot', value: 1 }))
      }
      check()
      page.setData({ spaceForAd: true })
      check(1)
      page.openLog()
      check(1, 0)
      page.closePanel()
      check()
      if (page.data.mode === 'snooker') {
        page.strike(tap({ type: 'foul', value: 6 }))
        check()
      }
      page.finish()
      check()
    } else if (page.distributeBalls) {
      page.distributeBalls()
      check()
      for (let index = 0; index < 3; index++) {
        page.setData({ pressing: index })
        check()
        page.setData({ revealed: index, visibleBalls: page.match.hands[index] })
        check()
        page.hideHand()
        check()
      }
      page.editName(tap({ index: 1 }))
      check()
    } else if (page.changeFilter) {
      for (const value of ['quick', 'local', 'pool']) {
        page.selectSource(tap({ value }))
        check(1)
      }
      page.changeFilter(tap({ code: 'nine' }))
      check(1)
      page.adClose()
      check()
    } else {
      page.toggleBill()
      page.chooseBill(tap({ hourly: true }))
      check(1)
      page.toggleLog()
      check(1)
      page.setData({ info: null })
      check()
    }
  } finally {
    page.onUnload?.()
  }
}
console.log('微信编译通过，' + app.pages.length + ' 个页面，' + shared.length + ' 个共用模板，' + assertions + ' 个界面状态。')
