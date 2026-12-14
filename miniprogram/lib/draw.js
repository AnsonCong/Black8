const { DEFAULT_NAMES } = require('./game')

function empty(names) {
  return { names: names || DEFAULT_NAMES.slice(0, 3), hands: [], seen: [false, false, false] }
}

function valid(state) {
  if (!state || !Array.isArray(state.names) || state.names.length !== 3 ||
      !Array.isArray(state.seen) || state.seen.length !== 3 || !Array.isArray(state.hands)) return false
  if (!state.hands.length) return true
  return state.hands.length === 3 && state.hands.every(hand => Array.isArray(hand) && hand.length === 5) &&
    [].concat(...state.hands).sort((a, b) => a - b).every((n, i) => n === i + 1)
}

function deal(names, random = Math.random) {
  const balls = Array.from({ length: 15 }, (_, i) => i + 1)
  for (let i = balls.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const n = balls[i]
    balls[i] = balls[j]
    balls[j] = n
  }
  return {
    ...empty(names),
    hands: [0, 5, 10].map(offset => balls.slice(offset, offset + 5).sort((a, b) => a - b))
  }
}

module.exports = { empty, valid, deal }
