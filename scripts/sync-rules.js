// black8-backend owns the scoring vocabulary. A frontend checkout can validate its own snapshot.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const backend = process.env.BLACK8_BACKEND_DIR || path.join(__dirname, '../server')
const source = path.resolve(backend, 'src/main/resources/rules/mahjong.json')
const target = path.join(__dirname, '../miniprogram/lib/mahjong-data.js')

function render(data) {
  const json = JSON.stringify(data, null, 2)
  const hash = createHash('sha256').update(json).digest('hex')
  return '// 由 scripts/sync-rules.js 从 black8-backend 生成，请勿手工修改。\n' +
    '// SHA-256 ' + hash + '\nmodule.exports = ' + json + '\n'
}

function readSource() {
  if (!fs.existsSync(source)) throw new Error('找不到后端麻将规则，请将 BLACK8_BACKEND_DIR 指向 black8-backend 仓库根目录')
  return JSON.parse(fs.readFileSync(source, 'utf8'))
}

function checkRules() {
  const compareBackend = process.env.BLACK8_BACKEND_DIR || fs.existsSync(source)
  const expected = render(compareBackend ? readSource() : require(target))
  assert.ok(fs.readFileSync(target, 'utf8') === expected, '麻将规则校验失败，请配置后端路径后在前端运行 npm run rules:sync')
}

if (require.main === module) {
  if (process.argv.includes('--check')) checkRules()
  else fs.writeFileSync(target, render(readSource()))
}
module.exports = { checkRules }
