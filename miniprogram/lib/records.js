const api = require('./online')

// The cursor uses (time, id) so two closing reports in the same millisecond stay distinct.
async function read(scope, alive = () => true, until = 0) {
  let url = '/records'
  const seen = new Set()
  const items = []
  let now
  while (alive()) {
    const result = await api.call('GET', url, undefined, undefined, scope)
    if (!alive()) return null
    if (!result || !Array.isArray(result.items)) throw new Error('暂时无法读取战绩')
    if (!now) now = result.now
    for (const row of result.items) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      items.push(row)
    }
    const last = result.items[result.items.length - 1]
    if (!result.more || !last || (until && last.closedAt < until)) break
    const next = '/records?beforeTime=' + last.closedAt + '&beforeId=' + encodeURIComponent(last.id)
    if (url === next) throw new Error('请重新加载战绩')
    url = next
  }
  return { items, now }
}
function open(item) {
  const route = item.kind === 'CUP' ? '/page/tournament/index?report=1&id=' : '/page/room/index?online=1&view=report&id='
  wx.navigateTo({ url: route + encodeURIComponent(item.id) })
}
module.exports = { read, open }
