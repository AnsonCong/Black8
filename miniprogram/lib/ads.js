// 每页最多一个文末原生模板。可逐个替换为流量主后台新建的广告位，置空即停用。
const table = 'adunit-629a09d1f73c8161'
const snooker = 'adunit-e43292f9ab96bd64'
const units = { eight: table, nine: table, snooker, draw: snooker, history: table, result: snooker,
  score: table, poolScore: snooker }

function data(slot) {
  return { adUnit: units[slot] || '', adHidden: false, adClosed: false }
}

const events = {
  adLoad() { this.setData({ adHidden: false }) },
  adError() { this.setData({ adHidden: true }) },
  adClose() { this.setData({ adClosed: true }) }
}

module.exports = { data, events }
