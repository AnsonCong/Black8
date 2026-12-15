const cups = require('./cup-store')
const rules = require('./tournament')
const device = require('./device')

const data = { qr: null, posterPath: '', anonymous: true, generating: false, posterRound: 1 }
function content(c, round, anonymous) {
  const name = (n, text) => n && anonymous ? n + ' 号选手' : text
  const final = c.games[c.games.length - 1]
  if (c.phase === 'DONE') {
    const other = final.winner === final.a ? final.b : final.a
    return { label: '荣誉榜', rows: [
      ['冠军', name(final.winner, c.podium[0]), c.gold],
      ['亚军', name(other, c.podium[1]), c.silver],
      ['决赛', final.result === 'FORFEIT' ? '弃权' : final.x + ' : ' + final.y,
        name(final.a, final.left) + '  /  ' + name(final.b, final.right)]
    ] }
  }
  if (c.phase === 'LIVE') {
    const current = c.rounds[round - 1]
    return { label: current.title + ' · 对阵表', rows: current.list.map(g => [
      g.bye ? '轮空' : '#' + g.no,
      name(g.a, g.left) + (g.bye ? '　直接晋级' : '   ' + (g.result === 'SCORE' ? g.outcome : 'VS') + '   ' + name(g.b, g.right)),
      g.bye ? '' : g.winner ? name(g.winner, g.winnerName) + (g.result === 'FORFEIT' ? ' · 对方弃权' : ' · 胜') : g.plan
    ]) }
  }
  return { label: c.canJoin ? '赛事招募' : '赛事安排', rows: [
    ['赛制', c.cap + ' 人单败淘汰', '常规轮抢 ' + c.race + ' · 半决赛抢 ' + c.semiRace + ' · 决赛抢 ' + c.finalRace],
    ['场馆', c.venue, c.address],
    ...(c.deadline ? [['截止', c.deadline.replace('T', ' '), '请在报名截止前提交']] : []),
    ...(c.gold ? [['冠军', c.gold, '']] : []), ...(c.silver ? [['亚军', c.silver, '']] : [])
  ] }
}
function drawCode(ctx, scene, x, y) {
  const qr = require('../vendor/qrcode-generator')(0, 'Q')
  qr.addData('ZMPC1:' + scene)
  qr.make()
  const n = qr.getModuleCount()
  const cell = Math.floor(288 / (n + 8))
  const margin = Math.floor((288 - n * cell) / 2)
  ctx.fillStyle = '#fff'
  ctx.fillRect(x, y, 288, 288)
  ctx.fillStyle = '#10251d'
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (qr.isDark(i, j)) ctx.fillRect(x + margin + j * cell, y + margin + i * cell, cell, cell)
  }
}
function paint(canvas, c, round, anonymous, mini, now = Date.now()) {
  const page = content(c, round, anonymous)
  const height = 458 + page.rows.length * 142 + (c.local ? 146 : 420)
  canvas.width = 1080
  canvas.height = height
  const ctx = canvas.getContext('2d')
  const cream = '#fffdf1', gold = '#ffe096', muted = '#c6e3d8', ink = '#103f31'
  function text(value, x, y, size, color, max = 900, weight = 'normal', align = 'left') {
    ctx.fillStyle = color
    ctx.font = weight + ' ' + size + 'px sans-serif'
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.fillText(String(value || ''), x, y, max)
  }
  function dot(x, y, r, color) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  const bg = ctx.createLinearGradient(0, 0, 500, height)
  bg.addColorStop(0, '#096b50')
  bg.addColorStop(1, '#032f29')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 1080, height)
  for (const y of [0, height]) for (const x of [0, 1080]) {
    dot(x, y, 62, '#89a991')
    dot(x, y, 53, '#07241d')
  }
  for (let x = 160; x <= 920; x += 190) { dot(x, 29, 5, muted); dot(x, height - 29, 5, muted) }
  dot(913, 147, 84, '#003d33')
  dot(912, 134, 82, c.game === 'EIGHT' ? '#121d24' : '#b4392a')
  dot(887, 109, 43, c.game === 'EIGHT' ? cream : '#e65a43')
  if (c.game === 'EIGHT') text('8', 887, 112, 54, '#121d24', 60, 'bold', 'center')
  text('桌麻牌记分工具    /    ' + c.project, 80, 96, 34, muted)
  text(page.label, 78, 188, 57, gold, 720, 'bold')
  text(c.title, 75, 282, 71, cream, 930, 'bold')
  text(c.when + (c.local ? '  ·  本机快赛' : ' 集合  ·  ' + c.city + '  ' + c.venue), 80, 372, 34, muted)
  page.rows.forEach(([label, title, line], i) => {
    const top = 435 + i * 142
    ctx.fillStyle = label === '冠军' ? gold : cream
    ctx.fillRect(72, top, 936, 139)
    text(label, 102, top + 69, 35, '#437464', 140, 'bold')
    text(title, 254, top + (line ? 48 : 69), 44, ink, 714, 'bold')
    if (line) text(line, 254, top + 101, 29, '#46675b', 714)
  })
  if (!c.local) {
    if (mini) ctx.drawImage(mini, 717, height - 378, 288, 288)
    else drawCode(ctx, c.scene, 717, height - 378)
    text('赛事号', 84, height - 306, 34, muted)
    text(c.code.split('').join(' '), 80, height - 222, 71, gold, 550, 'bold')
    text(mini ? '微信扫码查看最新赛事' : '用小程序「赛事 → 扫码加入」', 84, height - 148, 32, cream, 586)
  }
  text('生成于 ' + rules.dateTime(now) + (c.local ? '' : '   ·   请以实时赛程为准'), 84, height - 84, 26, muted, 590)
}
function loadImage(canvas, src) {
  return new Promise(resolve => {
    const image = canvas.createImage()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = src
  })
}
function render(page, current, round, anonymous, qr) {
  return new Promise((resolve, reject) => {
    wx.createSelectorQuery().in(page).select('#cupPoster').fields({ node: true, size: true }).exec(async rows => {
      try {
        const canvas = rows[0].node
        const mini = qr && qr.mini ? await loadImage(canvas, qr.src) : null
        paint(canvas, current, round, anonymous, mini)
        wx.canvasToTempFilePath({ canvas, width: canvas.width, height: canvas.height,
          destWidth: canvas.width, destHeight: canvas.height, fileType: 'png',
          success: result => resolve(result.tempFilePath), fail: reject }, page)
      } catch (err) { reject(err) }
    })
  })
}
const actions = {
  async showCode() {
    this.stop()
    this.setData({ panel: 'code', qr: null, error: '' })
    try {
      const qr = this._cachedQR || await cups.qr(this.data.c, this._scope)
      if (!this._unloaded && this.data.panel === 'code') {
        this._cachedQR = qr
        this.setData({ qr })
      }
    } catch (err) { this.failure(err) }
  },
  codeError() {
    if (!this.data.qr || !this.data.qr.mini) return this.setData({ qr: null, error: '请改用赛事号加入' })
    this._cachedQR = cups.localCode(this.data.c.scene)
    this.setData({ qr: this._cachedQR })
  },
  poster() {
    this.stop()
    this.setData({ panel: 'poster', error: '', anonymous: true, posterRound: this.data.round || 1, posterPath: '' }, () => this.generate())
  },
  posterNames() {
    if (this.data.generating) return
    this.setData({ anonymous: !this.data.anonymous, posterPath: '' }, () => this.generate())
  },
  async generate() {
    if (this.data.generating) return
    const { c, posterRound, anonymous } = this.data
    this.setData({ generating: true, error: '' })
    try {
      const qr = c.local ? null : this._cachedQR || await cups.qr(c, this._scope)
      if (this._unloaded || this.data.panel !== 'poster') return
      this._cachedQR = qr
      const posterPath = await render(this, c, posterRound, anonymous, qr)
      if (!this._unloaded && this.data.panel === 'poster') this.setData({ posterPath })
    } catch (err) { this.failure(new Error('生成失败，请重试或使用赛事号分享')) }
    finally { if (!this._unloaded) this.setData({ generating: false }) }
  },
  viewPoster() {
    if (this.data.posterPath) wx.previewImage({ urls: [this.data.posterPath] })
    else if (!this.data.generating) this.generate()
    else device.tip('海报正在生成')
  }
}
module.exports = { data, actions, paint, content }
