// 5:4 的分享图，不含本地战绩 ID、操作记录或广告。
function paint(ctx, info, players) {
  const cream = '#fffdf3'
  const yellow = '#ffdd72'
  const dim = '#c5e5d6'
  function label(value, x, y, size, color, align, width, weight) {
    ctx.font = (weight || 'bold') + ' ' + size + 'px sans-serif'
    ctx.fillStyle = color
    ctx.textAlign = align || 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(value), x, y, width || 850)
  }
  function circle(x, y, r, color) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fill()
  }
  const felt = ctx.createLinearGradient(0, 0, 450, 800)
  felt.addColorStop(0, '#097055')
  felt.addColorStop(1, '#062e28')
  ctx.fillStyle = felt
  ctx.fillRect(0, 0, 1000, 800)
  for (const x of [0, 1000]) {
    for (const y of [0, 800]) {
      circle(x, y, 51, '#87a88a')
      circle(x, y, 45, '#091f1b')
    }
  }
  for (const x of [170, 335, 500, 665, 830]) {
    for (const y of [20, 780]) circle(x, y, 4, '#92c1ab')
  }
  ctx.save()
  ctx.transform(1, 0, -.16, 1, 0, 0)
  label('BLACK8', 86, 85, 44, cream, 'left')
  ctx.restore()
  label(info.title + '   /   ' + info.rule, 922, 85, 34, dim, 'right', 605, 'normal')
  ctx.fillStyle = 'rgba(205,245,211,0.26)'
  ctx.fillRect(76, 140, 848, 2)
  ctx.fillRect(76, 657, 848, 2)
  label(info.outcome, 500, 219, 55, yellow)
  if (players.length === 2) {
    players.forEach((player, i) => {
      const x = i === 0 ? 270 : 730
      label(player.score, x, 406, 205, cream, 'center', 350)
      label(player.name, x, 540, 44, cream, 'center', 386)
      label(player.stat, x, 600, 30, dim, 'center', 388, 'normal')
    })
    circle(500, 375, 12, dim)
    circle(500, 433, 12, dim)
  } else {
    const stride = 366 / players.length
    players.slice().sort((a, b) => a.rank - b.rank).forEach((player, i) => {
      const y = 275 + (i + .5) * stride
      const color = player.winner ? yellow : cream
      label(player.rank, 125, y, 34, dim)
      label(player.name, 200, y, 42, color, 'left', 390)
      label(player.score, 880, y, 60, color, 'right', 270)
    })
  }
  label(info.date, 78, 715, 31, dim, 'left', 510, 'normal')
  label('用时  ' + info.time, 922, 715, 31, dim, 'right', 365, 'normal')
}

function render(page, info, players) {
  return new Promise((resolve, reject) => {
    wx.createSelectorQuery().in(page).select('#poster').fields({ node: true, size: true }).exec(res => {
      try {
        const canvas = res[0].node
        canvas.width = 1000
        canvas.height = 800
        paint(canvas.getContext('2d'), info, players)
        wx.canvasToTempFilePath({
          canvas, width: 1000, height: 800, destWidth: 1000, destHeight: 800,
          fileType: 'png', success: result => resolve(result.tempFilePath), fail: reject
        }, page)
      } catch (err) {
        reject(err)
      }
    })
  })
}

module.exports = { paint, render }
