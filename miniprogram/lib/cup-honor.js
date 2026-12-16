// 1080 × 1440 的荣誉海报。姓名、奖品、决赛均复用标准版已处理匿名的文案。
function paintHonor(canvas, cup, rows, preview, drawCode) {
  canvas.width = 1080
  canvas.height = 1440
  const ctx = canvas.getContext('2d')
  const gold = '#f6d58e', ivory = '#fffae8', pale = '#c8dbca', bronze = '#ae9054'
  const eight = cup.game === 'EIGHT'
  function line(x, y, endX, endY, color = bronze, width = 2) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(endX, endY)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  function circle(x, y, r, color, width = 0) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    if (width) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.stroke()
    } else {
      ctx.fillStyle = color
      ctx.fill()
    }
  }
  function text(value, x, y, size, color, max = 892, bold = false, align = 'center') {
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.font = (bold ? 'bold ' : '') + size + 'px sans-serif'
    ctx.fillText(String(value), x, y, max)
  }
  function star(x, y, r) {
    ctx.beginPath()
    ctx.moveTo(x, y - r)
    for (const [a, b] of [[.18, -.18], [.8, 0], [.18, .18], [0, 1], [-.18, .18], [-.8, 0], [-.18, -.18]]) {
      ctx.lineTo(x + r * a, y + r * b)
    }
    ctx.closePath()
    ctx.fillStyle = gold
    ctx.fill()
  }
  const bg = ctx.createRadialGradient(540, 475, 40, 540, 475, 955)
  bg.addColorStop(0, '#225447')
  bg.addColorStop(.52, '#0a312a')
  bg.addColorStop(1, '#041c1a')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 1080, 1440)
  for (const offset of [32, 45]) {
    ctx.strokeStyle = offset === 32 ? bronze : '#6c734d'
    ctx.lineWidth = offset === 32 ? 3 : 1
    ctx.strokeRect(offset, offset, 1080 - offset * 2, 1440 - offset * 2)
  }
  for (const x of [45, 1035]) for (const y of [45, 1395]) star(x, y, 18)
  text(cup.project + '    /    荣 誉 榜', 540, 104, 32, gold, 520, true)
  line(145, 102, 315, 102)
  line(765, 102, 935, 102)
  text(cup.title, 540, 194, 65, ivory, 910, true)
  text([cup.day, cup.city, cup.venue].filter(Boolean).join('   ·   '), 540, 268, 32, pale)

  // 月桂枝围绕与项目匹配的台球。球面、金边和叶片均为本地 Canvas 绘制。
  const cx = 540, cy = 465
  for (const dir of [-1, 1]) {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(dir, 1)
    ctx.beginPath()
    ctx.moveTo(-10, 156)
    ctx.bezierCurveTo(109, 139, 198, 88, 205, -78)
    ctx.strokeStyle = bronze
    ctx.lineWidth = 4
    ctx.stroke()
    for (let i = 0; i <= 8; i++) {
      const t = .125 + i * .104
      const u = 1 - t
      const x = -10 * u ** 3 + 327 * u * u * t + 594 * u * t * t + 205 * t ** 3
      const y = 156 * u ** 3 + 417 * u * u * t + 264 * u * t * t - 78 * t ** 3
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(-.15 - t * t * 1.39)
      for (const side of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.quadraticCurveTo(3, 25 * side, 36, 31 * side)
        ctx.quadraticCurveTo(27, 6 * side, 0, 0)
        ctx.fillStyle = side === 1 ? gold : '#c6a96b'
        ctx.fill()
      }
      ctx.restore()
    }
    ctx.restore()
  }
  circle(cx, cy, 127, bronze, 2)
  circle(cx, cy, 119, gold, 6)
  circle(cx, cy, 111, '#0a1612')
  const ball = ctx.createRadialGradient(cx - 41, cy - 69, 3, cx, cy, 105)
  ball.addColorStop(0, eight ? '#81928a' : '#ffaca1')
  ball.addColorStop(.38, eight ? '#24322f' : '#d94b37')
  ball.addColorStop(.88, eight ? '#070e11' : '#781a12')
  ball.addColorStop(1, eight ? '#27302c' : '#a3422b')
  circle(cx, cy, 104, ball)
  if (eight) {
    circle(cx, cy, 54, '#ffebba')
    text('8', cx, cy + 4, 76, '#15221c', 100, true)
  }
  for (const dir of [-1, 1]) {
    star(cx + 304 * dir, cy - 39, 20)
    star(cx + 275 * dir, cy + 47, 10)
  }
  star(cx, cy + 154, 15)
  text('冠　军', cx, 677, 42, gold, 320, true)
  text(rows[0][1], cx, 764, 84, ivory, 882, true)
  if (rows[0][2]) text(rows[0][2], cx, 842, 34, gold)
  line(104, 887, 976, 887, '#727952')
  text('亚军', 109, 945, 35, gold, 110, true, 'left')
  text(rows[1][1], 223, 945, 40, ivory, rows[1][2] ? 365 : 718, true, 'left')
  if (rows[1][2]) text(rows[1][2], 969, 945, 31, pale, 355, false, 'right')
  text('决赛', 109, 1015, 35, gold, 110, true, 'left')
  text(rows[2][2], 223, 1015, 32, pale, 505, false, 'left')
  text(rows[2][1], 969, 1015, 44, ivory, 215, true, 'right')
  line(104, 1071, 976, 1071, '#727952')
  if (preview) {
    // 样张直接绘制预览标记，不生成可长按保存的高清赛事凭证。
    text('鎏金版   ·   效果预览', cx, 1191, 49, gold, 860, true)
    text('解锁后可保存含赛事码的完整海报', cx, 1278, 33, pale)
  } else {
    text('桌麻牌记分工具   /   赛事号', 107, 1162, 32, pale, 527, false, 'left')
    text(cup.code.split('').join(' '), 103, 1242, 70, gold, 524, true, 'left')
    const mini = drawCode(ctx, 710, 1097)
    text(mini ? '微信扫码回顾赛果' : '小程序「赛事 → 扫码加入」', 107, 1323, 31, ivory, 548, false, 'left')
  }
}

module.exports = paintHonor
