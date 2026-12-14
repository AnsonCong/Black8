// on = 1 红球，0 任意彩球，2..7 顺序清彩，8 结束。最后一颗红球后仍有一次选彩机会。
const BALLS = ['', '红', '黄', '绿', '棕', '蓝', '粉', '黑']

function tablePoints(board) {
  if (board.on <= 1) return board.reds * 8 + 27 + (board.on === 0 ? 7 : 0)
  return 28 - (board.on - 1) * board.on / 2
}

function initial(reds) {
  return { scores: [0, 0], turn: -1, reds, on: 1, run: 0, best: [0, 0], respot: false }
}

function changeTurn(board) {
  const on = board.on === 0 ? (board.reds ? 1 : 2) : board.on
  return { ...board, on, turn: 1 - board.turn, run: 0 }
}

function finishBlack(board) {
  if (board.scores[0] === board.scores[1]) {
    return { ...board, on: 7, turn: -1, run: 0, respot: true }
  }
  return { ...board, on: 8, respot: false }
}

function canPot(board, n) {
  return board.turn >= 0 && board.on < 8 &&
    (board.on === 0 ? n >= 2 && n <= 7 : board.on === n)
}

function options(board, last) {
  const previous = last && last.action
  const afterFoul = !!previous && previous.type === 'foul' && board.on < 7 && board.turn >= 0
  const extraRed = !!previous && board.on === 0 && board.reds > 0 &&
    (previous.type === 'extraRed' || previous.type === 'free' || (previous.type === 'pot' && previous.n === 1))
  return { afterFoul, extraRed }
}

function next(board, action, config, last) {
  const { type, n } = action
  if (board.on === 8 || !Number.isInteger(n)) return null
  if (type === 'start' && board.turn === -1 && (n === 0 || n === 1)) return { ...board, turn: n }
  if (board.turn < 0) return null

  if (type === 'switch') return changeTurn(board)
  if (type === 'reds') {
    const reds = board.reds + n
    if (Math.abs(n) !== 1 || reds < 0 || reds > config.reds || board.on > 2) return null
    // 只校正台面，不改分。清彩开始后若误减至 0，仍可恢复红球。
    const on = board.on === 0 ? 0 : (reds ? 1 : 2)
    return { ...board, reds, on }
  }

  const scores = board.scores.slice()
  if (type === 'foul') {
    if (n < Math.max(4, board.on) || n > 7) return null
    scores[1 - board.turn] += n
    const result = changeTurn({ ...board, scores })
    return board.on === 7 ? finishBlack(result) : result
  }
  const { afterFoul, extraRed } = options(board, last)
  if (type === 'replay' && afterFoul) {
    // 原位重打保留判罚，击球方和目标球回到犯规前，原单杆已结束。
    return { ...board, on: last.before.on, turn: last.before.turn, run: 0 }
  }
  let value
  if (type === 'pot' && canPot(board, n)) value = n
  else if (type === 'free' && afterFoul) value = board.on
  else if (type === 'extraRed' && extraRed) value = 1
  else return null

  scores[board.turn] += value
  const run = board.run + value
  const best = board.best.slice()
  best[board.turn] = Math.max(best[board.turn], run)
  const updated = { ...board, scores, run, best }
  // 自由球入袋后复位，不扣红球，也不推进清彩顺序。
  if (type === 'free') return { ...updated, on: board.on === 1 ? 0 : board.on }
  if (type === 'extraRed') return { ...updated, reds: board.reds - 1 }
  if (board.on === 1) return { ...updated, reds: board.reds - 1, on: 0 }
  if (board.on === 0) return { ...updated, on: board.reds ? 1 : 2 }
  return board.on === 7 ? finishBlack(updated) : { ...updated, on: board.on + 1 }
}

module.exports = { BALLS, initial, next, canPot, tablePoints, options }
