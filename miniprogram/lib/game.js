// 三种记分共用一条可恢复的时间线。状态机不依赖 wx，所有时间均为毫秒。
const snooker = require('./snooker')

const MODES = {
  eight: { title: '中式八球', path: '/page/chinese8ball/index' },
  nine: { title: '九球追分', path: '/page/chase9ball/index' },
  snooker: { title: '斯诺克', path: '/page/snooker/index' }
}
const DEFAULT_NAMES = ['球友 A', '球友 B', '球友 C', '球友 D']
const BREAK_RULES = ['胜方开球', '轮流开球', '负方开球']
const UNDO_LIMIT = 200

function cleanName(value, index) {
  return Array.from(String(value || '').trim()).slice(0, 8).join('') || DEFAULT_NAMES[index]
}

function settings(mode, config = {}) {
  const names = Array.isArray(config.names) ? config.names : []
  const count = mode === 'nine' ? Math.max(2, Math.min(4, names.length)) : 2
  const base = { names: DEFAULT_NAMES.slice(0, count).map((_, i) => cleanName(names[i], i)) }
  const validStep = n => Number.isInteger(n) && n > 0 && n <= 999 ? n : 10
  if (mode === 'eight') {
    return {
      ...base,
      target: Number.isInteger(config.target) && config.target >= 0 && config.target <= 99 ? config.target : 5,
      first: config.first === 1 ? 1 : 0,
      rule: [0, 1, 2].includes(config.rule) ? config.rule : 0
    }
  }
  if (mode === 'nine') {
    return { ...base, linked: !!config.linked, plus: validStep(config.plus), minus: validStep(config.minus) }
  }
  return { ...base, reds: [6, 10, 15].includes(config.reds) ? config.reds : 15 }
}

function create(mode, options) {
  const config = settings(mode, options)
  let board
  if (mode === 'eight') board = { scores: [0, 0], racks: '' }
  if (mode === 'nine') board = { scores: config.names.map(() => 0), turn: 0 }
  if (mode === 'snooker') board = snooker.initial(config.reds)
  if (!board) throw new Error('未知玩法')
  return {
    version: 1, mode, config, board, flipped: false, steps: [], count: 0,
    started: null, since: null, elapsed: 0
  }
}

function validBoard(mode, config, board) {
  if (!board || !Array.isArray(board.scores) || !board.scores.every(Number.isInteger) ||
      board.scores.length !== config.names.length) return false
  if (mode === 'eight') {
    return typeof board.racks === 'string' && board.racks.length === board.scores[0] + board.scores[1] &&
      /^[01]*$/.test(board.racks)
  }
  if (mode === 'nine') return Number.isInteger(board.turn) && board.turn >= 0 && board.turn < board.scores.length
  return mode === 'snooker' && Array.isArray(board.best) && board.best.length === 2 &&
    board.best.every(Number.isInteger) && Number.isInteger(board.run) && [-1, 0, 1].includes(board.turn) &&
    Number.isInteger(board.reds) && board.reds >= 0 && board.reds <= config.reds &&
    Number.isInteger(board.on) && board.on >= 0 && board.on <= 8
}

function validConfig(mode, config) {
  if (!config || !Array.isArray(config.names) || !config.names.every(n => typeof n === 'string')) return false
  const expected = settings(mode, config)
  return expected.names.length === config.names.length &&
    Object.keys(expected).every(key => key === 'names' || config[key] === expected[key])
}

function valid(game, mode) {
  if (!game || game.version !== 1 || game.mode !== mode || !validConfig(mode, game.config)) return false
  const { config, board, steps, count } = game
  return validBoard(mode, config, board) && Number.isInteger(count) && count >= 0 &&
    Number.isFinite(game.elapsed) && [game.started, game.since].every(n => n === null || Number.isFinite(n)) &&
    Array.isArray(steps) && steps.length <= Math.min(count, UNDO_LIMIT) &&
    steps.every(step => step && step.action && validBoard(mode, config, step.before))
}

function validRecord(row) {
  return row && typeof row.id === 'string' && validConfig(row.mode, row.config) &&
    validBoard(row.mode, row.config, row.board) && Number.isFinite(row.ended) &&
    Number.isFinite(row.elapsed) && Array.isArray(row.log)
}

function configure(game, changes) {
  const config = settings(game.mode, { ...game.config, ...changes })
  if (game.mode === 'eight' && config.target !== game.config.target &&
      config.target && Math.max(...game.board.scores) >= config.target) return game
  const resetBoard = config.names.length !== game.board.scores.length ||
    config.reds !== game.config.reds || config.linked !== game.config.linked
  if (resetBoard && game.count) return game
  return { ...game, config, board: resetBoard ? create(game.mode, config).board : game.board }
}

function breaker({ board, config }) {
  if (!board.racks.length) return config.first
  if (config.rule === 1) return (config.first + board.racks.length) % 2
  const winner = Number(board.racks.slice(-1))
  return config.rule === 2 ? 1 - winner : winner
}

function isOver({ mode, config, board }) {
  if (mode === 'eight') return config.target > 0 && Math.max(...board.scores) >= config.target
  return mode === 'snooker' && board.on === 8
}

function duration(game, now) {
  return game.elapsed + (game.since === null ? 0 : Math.max(0, now - game.since))
}

function toggleClock(game, now) {
  if (isOver(game)) return game
  if (game.since !== null) return { ...game, elapsed: duration(game, now), since: null }
  return { ...game, started: game.started === null ? now : game.started, since: now }
}

function eightBall(board, { type, p, n }) {
  if (type !== 'rack' || (p !== 0 && p !== 1) || (n !== 1 && n !== -1)) return null
  const scores = board.scores.slice()
  scores[p] += n
  if (scores[p] < 0 || scores[p] > 999) return null
  // 手动减局撤回该选手最近赢下的一局，开球次序和逐局记录一起更新。
  const i = board.racks.lastIndexOf(String(p))
  const racks = n > 0 ? board.racks + p : board.racks.slice(0, i) + board.racks.slice(i + 1)
  return { scores, racks }
}

function nineBall(board, { type, n }, { linked }) {
  if (type !== 'points' || !Number.isInteger(n) || !n || Math.abs(n) > 999) return null
  const scores = board.scores.map((score, i) => {
    if (!linked) return i === board.turn ? score + n : score
    return score + (i === board.turn ? n * (board.scores.length - 1) : -n)
  })
  return scores.some(score => Math.abs(score) > 999999) ? null : { ...board, scores }
}

function play(game, action, now) {
  if (isOver(game)) return game
  const { board, mode, config } = game
  let next
  if (mode === 'eight') next = eightBall(board, action)
  if (mode === 'nine') next = nineBall(board, action, config)
  if (mode === 'snooker') next = snooker.next(board, action, config, game.steps[game.steps.length - 1])
  if (!next) return game
  const timed = game.started === null ? toggleClock(game, now) : game
  const step = {
    before: board, action, at: duration(timed, now),
    running: timed.since !== null, autoStart: game.started === null
  }
  const updated = {
    ...timed, board: next, count: game.count + 1,
    steps: game.steps.slice(1 - UNDO_LIMIT).concat(step)
  }
  if (isOver(updated)) return { ...updated, elapsed: step.at, since: null }
  return updated
}

function undo(game, now) {
  const last = game.steps[game.steps.length - 1]
  if (!last) return game
  const previous = { ...game, board: last.before, steps: game.steps.slice(0, -1), count: game.count - 1 }
  if (last.autoStart) return { ...previous, since: null, started: null, elapsed: 0 }
  if (isOver(previous)) return { ...previous, elapsed: duration(game, now), since: null }
  if (isOver(game) && last.running) return { ...previous, since: now }
  return previous
}

function signed(n) {
  return n > 0 ? '+' + n : String(n)
}

function describe(step, config) {
  const { before, action } = step
  const { type, n, p } = action
  const name = config.names[before.turn]
  if (type === 'rack') return config.names[p] + (n === 1 ? ' 赢得一局' : ' 减一局')
  if (type === 'points') return name + ' ' + signed(n * (config.linked ? config.names.length - 1 : 1)) +
    (config.linked ? '，其余各 ' + signed(-n) : '')
  if (type === 'start') return config.names[n] + (before.respot ? ' 争黑先打' : ' 开球')
  if (type === 'switch') return '换 ' + config.names[1 - before.turn] + ' 击球'
  if (type === 'foul') return name + ' 犯规，对手 +' + n
  if (type === 'replay') return config.names[1 - before.turn] + ' 原位重打'
  if (type === 'free') return name + ' · 自由球 +' + before.on
  if (type === 'extraRed') return name + ' · 同杆多进红球 +1'
  if (type === 'reds') return '台面红球 ' + signed(n)
  return name + ' · ' + snooker.BALLS[n] + '球 +' + n
}

function clockText(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const pad = n => n < 10 ? '0' + n : '' + n
  const hours = Math.floor(total / 3600)
  return (hours ? pad(hours) + ':' : '') + pad(Math.floor(total / 60) % 60) + ':' + pad(total % 60)
}

function ruleText(mode, config) {
  if (mode === 'eight') return config.target ? (config.target * 2 - 1) + ' 局 ' + config.target + ' 胜' : '自由局'
  if (mode === 'nine') return config.names.length + ' 人 · ' + (config.linked ? '联动记分' : '独立记分')
  return config.reds + ' 颗红球'
}

function leaders(scores) {
  const top = Math.max(...scores)
  return scores.map((n, i) => n === top ? i : -1).filter(i => i >= 0)
}

function resultText(names, scores) {
  const winners = leaders(scores)
  if (winners.length === scores.length) return '平局'
  if (winners.length > 1) return winners.length + ' 人并列第一'
  return names[winners[0]] + ' 获胜'
}

function timeline(match, limit = UNDO_LIMIT) {
  const steps = match.steps.slice(-limit)
  return steps.map((step, i) => {
    const after = i + 1 < steps.length ? steps[i + 1].before : match.board
    return {
      num: match.count - steps.length + i + 1,
      time: clockText(step.at), text: describe(step, match.config), scores: after.scores.join(' : ')
    }
  })
}

function record(game, now) {
  const { mode, config, board, started } = game
  return {
    id: mode + '-' + started, mode, config, board,
    ended: now, elapsed: duration(game, now), count: game.count, log: timeline(game, 60)
  }
}

module.exports = {
  MODES, DEFAULT_NAMES, BREAK_RULES, UNDO_LIMIT, cleanName, create, valid, validRecord, configure, breaker,
  duration, toggleClock, isOver, play, undo, describe, clockText, ruleText, leaders, resultText, timeline, record
}
