// 用微信开发者工具自带的编译器检查所有路由，并执行模板检查绑定和广告边界。
// 非默认安装目录可通过 WX_COMPILER_DIR 指定 wcc、wcsc 所在目录。
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { root, launch, mockDevice, tap } = require('./helpers')
const game = require('../miniprogram/lib/game')
const store = require('../miniprogram/lib/store')
const app = require('../miniprogram/app.json')

const dir = process.env.WX_COMPILER_DIR ||
  '/Applications/wechatwebdevtools.app/Contents/Resources/package.nw/node_modules/wcc-exec'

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
const errors = []
const warn = (...args) => errors.push(args.join(' '))
const context = { window: {}, console: { warn, log: warn, error: warn } }
vm.runInNewContext(source, context, { timeout: 5000 })
const asset = name => assert.ok(fs.existsSync(path.join(root, name)), '缺失资源 ' + name)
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
  const check = (expectedAds = 0) => {
    const tree = render(page.data)
    assert.ok(tree.children.length, '空白页面 ' + route)
    let ads = 0
    const revealed = []
    let masked = 0
    let buttons = 0
    let wideUndo = 0
    function visit(node, inDisplay = false, inButton = false) {
      if (!node || typeof node !== 'object') return
      const attrs = node.attr || {}
      const classes = String(attrs.class || '').split(/\s+/)
      if (classes.includes('wide-undo')) {
        wideUndo++
        assert.equal(attrs.bindtap, 'undo')
        assert.equal(!!attrs.disabled, !page.data.canUndo, '横屏撤销状态必须与可撤回记录一致')
      }
      inDisplay = inDisplay || classes.includes('peek')
      inButton = inButton || classes.includes('touch-area')
      if (classes.includes('touch-area')) {
        buttons++
        assert.equal(inDisplay, false, '看球按钮不应覆盖球号')
      }
      if (classes.includes('ball-back')) masked++
      if (classes.includes('revealed-ball')) {
        assert.ok(inDisplay && !inButton, '号码只能出现在独立看球区')
        revealed.push(attrs.src)
      }
      if (node.tag === 'wx-image') asset(attrs.src)
      if (node.tag === 'wx-ad-custom') {
        ads++
        assert.match(attrs.unitId, /^adunit-/)
      }
      for (const [attr, handler] of Object.entries(attrs)) {
        if (/^(bind|catch)/.test(attr)) {
          assert.equal(typeof page[handler], 'function', route + ' 缺失事件处理 ' + handler)
        }
      }
      for (const child of node.children || []) visit(child, inDisplay, inButton)
    }
    visit(tree)
    if (page.data.mode === 'eight') assert.equal(wideUndo, page.data.wide ? 1 : 0)
    if (page.distributeBalls && page.data.dealt) {
      assert.equal(buttons, 3)
      assert.equal(masked, page.data.revealed < 0 ? 5 : 0)
      assert.deepEqual(revealed, page.data.visibleBalls.map(n => '/assets/balls/' + n + '.png'))
    }
    assert.equal(ads, expectedAds, route + ' 广告数量不符合预期')
    assert.deepEqual(errors, [])
    assertions++
  }
  try {
    if (route === 'page/home/index' || route === 'page/me/index' || route === 'page/room/index') {
      check()
      page.toggleTheme()
      check()
      page.toggleTheme()
      assert.equal(page.onShareAppMessage().path, '/page/home/index')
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
      page.openSettings()
      check(1)
      page.closePanel()
      page.editName(tap({ index: 0 }))
      check(1)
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
      page.openLog()
      check()
      page.closePanel()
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
