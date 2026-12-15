const { MODES } = require('./game')

const brand = '桌麻牌记分工具'
const cover = '/assets/share-zmp.jpg'
const titles = {
  eight: '中式八球，比分和开球顺序一目了然',
  nine: '九球追分，球友一起记',
  snooker: '斯诺克，单杆得分和台面分随时看',
  draw: '三人分球，按住看球号，松手就隐藏'
}

// Always provide a static image. The default WeChat screenshot may show a private hand or room code.
function card(mode) {
  const path = mode === 'draw' ? '/page/ballDivide/index' : MODES[mode] && MODES[mode].path
  return {
    title: brand + '｜' + (path ? titles[mode] : '桌球、麻将、扑克，和朋友一起记分'),
    path: path || '/page/home/index',
    imageUrl: cover
  }
}

function timeline(mode) {
  return { title: card(mode).title, query: '', imageUrl: '/assets/share-zmp-square.jpg' }
}

function invitation(name, capacity, path) {
  return { title: '邀请你加入' + name + ' · ' + capacity + ' 人桌', path, imageUrl: '/assets/share-zmp-invite.jpg' }
}

function report(info, posterPath) {
  return {
    title: info.title + '战报 ' + info.scores + ' · ' + info.outcome,
    path: MODES[info.mode].path,
    imageUrl: posterPath || cover
  }
}

module.exports = { brand, card, timeline, invitation, report }
