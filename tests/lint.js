// 零依赖校验小程序的入口、配置、静态 require 和本地资源。
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const { root } = require('./helpers')
const project = require('../project.config.json')
const app = require('../miniprogram/app.json')
const checked = new Set()

function verify(file) {
  if (checked.has(file)) return
  const local = path.relative(root, file)
  assert.ok(!local.startsWith('..'), '运行时代码不可依赖小程序目录以外的文件 ' + local)
  assert.ok(fs.statSync(file).isFile(), '缺失文件 ' + local)
  assert.ok(!project.packOptions.ignore.some(item =>
    local === item.value || local.startsWith(item.value + path.sep)), '打包排除了运行时文件 ' + local)
  checked.add(file)
  const extension = path.extname(file)
  if (extension === '.json') JSON.parse(fs.readFileSync(file, 'utf8'))
  if (extension !== '.js') return
  const code = fs.readFileSync(file, 'utf8')
  new vm.Script(code, { filename: local })
  for (const match of code.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
    assert.ok(match[1].startsWith('.'), '出现外部运行时依赖 ' + match[1])
    verify(require.resolve(path.resolve(path.dirname(file), match[1])))
  }
}

for (const name of ['app.json', 'app.wxss', 'app.js', app.sitemapLocation]) verify(path.join(root, name))
for (const route of app.pages) {
  for (const ext of ['.json', '.js', '.wxml', '.wxss']) verify(path.join(root, route + ext))
}
for (const tab of app.tabBar.list) {
  assert.ok(app.pages.includes(tab.pagePath))
  verify(path.join(root, tab.iconPath))
  verify(path.join(root, tab.selectedIconPath))
  verify(path.join(root, tab.selectedIconPath.replace('-on.', '-night.')))
}
for (let i = 1; i <= 15; i++) {
  verify(path.join(root, 'assets/balls/' + i + '.png'))
  if (i <= 7) verify(path.join(root, 'assets/balls/s' + i + '.png'))
}
for (const name of ['share-zmp.jpg', 'share-zmp-invite.jpg', 'share-zmp-square.jpg']) verify(path.join(root, 'assets', name))
console.log('静态检查通过。已验证 ' + checked.size + ' 个入口、模块与资源文件。')
