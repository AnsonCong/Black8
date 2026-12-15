const api = require('./online')
const store = require('./store')
const rules = require('./tournament')
const share = require('./share')
const route = '/page/tournament/index'
const tab = '/page/events/index'
const key = 'quick.cups'
let nextSection = ''
function openMine(role = 0) {
  nextSection = { name: 'mine', role }
  wx.switchTab({ url: tab })
}
function section() {
  const current = nextSection
  nextSection = ''
  return current
}
function badge(count) {
  if (!api.ready() || !count) {
    if (wx.removeTabBarBadge) wx.removeTabBarBadge({ index: 1, fail() {} })
  } else if (wx.setTabBarBadge) wx.setTabBarBadge({ index: 1, text: count > 99 ? '99+' : String(count), fail() {} })
}
function updateBadge() {
  if (!api.ready()) return badge(0)
  return api.call('GET', '/cups/pending').then(res => badge(res.pending)).catch(() => {})
}

function history() {
  const items = store.read(key)
  return Array.isArray(items) ? items.filter(item => item && item.local && Array.isArray(item.games) && Array.isArray(item.players)) : []
}
function find(id) { return history().find(item => item.id === id) }
function save(item) {
  const all = history().filter(c => c.id !== item.id)
  const live = all.filter(c => c.phase !== 'DONE')
  const ended = all.filter(c => c.phase === 'DONE')
  rules.check(item.phase === 'DONE' || live.length < 10, '本机已有 10 场进行中的快赛，请先完成或删除一场')
  const updated = [item, ...live, ...ended.slice(0, item.phase === 'DONE' ? 19 : 20)]
  store.write(key, updated)
  return item
}
function remove(id) { store.write(key, history().filter(c => c.id !== id)) }
function quick(config, players, order, now = Date.now()) {
  const safe = rules.config(config, true, now)
  const cup = { ...safe, id: 'q-' + api.requestId(), local: true, owner: true, me: 0, players, games: [], changes: [],
    phase: 'OPEN', count: players.length, queue: 0, revision: 0, createdAt: now, closedAt: 0 }
  return save(rules.advance(cup, { type: 'DRAW', order }, now))
}
function change(cup, action) {
  const saved = find(cup.id)
  rules.check(saved && saved.revision === cup.revision, '本机快赛已变化，请重新打开')
  return save(rules.advance(saved, action))
}
// A draft is device-only. No account, consent choice, phone field or uploaded identity.
function drafts() {
  const saved = store.read('cup.drafts')
  return Array.isArray(saved) ? saved.filter(item => item && item.config && item.id) : []
}
function dropDraft(id) {
  return store.write('cup.drafts', drafts().filter(row => row.id !== id))
}
function saveDraft(data, id) {
  const items = drafts().filter(row => row.id !== id)
  rules.check(items.length < 20, '本机已保存 20 份草稿，请先删除不用的草稿')
  const config = {}
  for (const field of Object.keys(rules.initial(false))) config[field] = data[field]
  rules.check(!Object.values(config).some(v => typeof v === 'string' && /\d{10,}/.test(v)),
    '请把联系电话填到专用电话栏')
  const key = id || api.requestId()
  if (!store.write('cup.drafts', [{ id: key, config }, ...items])) throw new Error('保存失败，请检查本机空间')
  return key
}

function scene(raw) {
  if (typeof raw !== 'string' || raw.length > 80) return ''
  try {
    const token = decodeURIComponent(raw)
    return /^T[A-Za-z0-9_-]{22}$/.test(token) ? token : ''
  } catch (err) { return '' }
}
function scanValue(value) {
  if (!value) return ''
  if (!value.path) return typeof value.result === 'string' && value.result.startsWith('ZMPC1:') ? scene(value.result.slice(6)) : ''
  if (typeof value.path !== 'string' || value.path.length > 1024) return ''
  const parts = value.path.split('?')
  if (parts.length !== 2 || ![route, route.slice(1)].includes(parts[0])) return ''
  const keys = parts[1].split('&').filter(v => v.startsWith('scene='))
  return keys.length === 1 ? scene(keys[0].slice(6)) : ''
}
function open(cup) {
  wx.navigateTo({ url: route + (cup.local ? '?quick=' : '?id=') + encodeURIComponent(cup.id) })
}
function invitation(cup) {
  if (!cup || !scene(cup.scene) || cup.local) return share.card()
  return { ...share.card(), title: cup.title + ' · ' + (cup.phase === 'OPEN' ? '查看赛事与报名' : '查看对阵和赛果'),
    path: route + '?scene=' + cup.scene }
}
function localCode(token) {
  rules.check(scene(token), '赛事码暂不可用')
  const qr = require('../vendor/qrcode-generator')(0, 'Q')
  qr.addData('ZMPC1:' + token)
  qr.make()
  return { mini: false, src: qr.createDataURL(8, 32) }
}
async function qr(cup, scope) {
  try {
    if (scope && wx.getAccountInfoSync().miniProgram.envVersion === 'release') {
      const { image } = await api.call('POST', '/cups/' + cup.id + '/mini-code', undefined, undefined, scope)
      if (/^(iVBORw0KGgo|\/9j\/)/.test(image)) {
        return { mini: true, src: 'data:image/' + (image.startsWith('iVB') ? 'png' : 'jpeg') + ';base64,' + image }
      }
    }
  } catch (err) {
    if (['ACCOUNT', 'NOT_FOUND', 'CLOSED', 'AUTH', 'DENIED'].includes(err.code)) throw err
  }
  return localCode(cup.scene)
}

// Keep only an in-memory retry ticket on the current page. Never persist telephone numbers.
async function write(page, id, body) {
  const { accountScope } = await api.login()
  if (page._scope && page._scope !== accountScope) throw api.issue('账号已切换，请重新进入', 'ACCOUNT')
  const path = id ? '/cups/' + id + '/actions' : '/cups'
  const signature = JSON.stringify([accountScope, path, body])
  let ticket = page._ticket
  if (!ticket || ticket.signature !== signature) ticket = page._ticket = { signature, key: api.requestId() }
  try {
    const result = await api.eventWrite(path, body, ticket.key, accountScope)
    page._ticket = null
    return result
  } catch (err) {
    if (err.code !== 'NETWORK') page._ticket = null
    throw err
  }
}
module.exports = { route, tab, openMine, section, badge, updateBadge, history, find, quick, change, remove,
  drafts, dropDraft, saveDraft, scene, scanValue, open, invitation, qr, localCode, write }
