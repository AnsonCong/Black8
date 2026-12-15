// Seat IDs are stable even when the winner stays on the right. The queue is derived
// from the initial draw and a compact winner log so undo restores the exact order.
const limits = [0, 2, 3]
const sizeOptions = [3, 4, 5, 6, 7, 8]
const defaultName = n => '球友 ' + String.fromCharCode(65 + n)

function create(labels, limit, random) {
  if (!sizeOptions.includes(labels.length) || !limits.includes(limit)) throw new Error('请选择人数和轮台规则')
  const names = labels.map((value, i) => Array.from(value.trim()).slice(0, 8).join('') || defaultName(i))
  if (new Set(names).size !== names.length) throw new Error('有球友重名，换个称呼吧')
  const order = names.map((_, i) => i)
  if (random) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      const old = order[i]
      order[i] = order[j]
      order[j] = old
    }
  }
  return { names, limit, order, winners: '', started: Date.now() }
}

function standings(match) {
  if (!match || !Array.isArray(match.names) || !sizeOptions.includes(match.names.length) ||
      !Array.isArray(match.order) || match.order.length !== match.names.length ||
      new Set(match.order).size !== match.names.length || !limits.includes(match.limit) ||
      typeof match.winners !== 'string' || !/^[0-7]*$/.test(match.winners) ||
      match.names.some(n => typeof n !== 'string' || !n) ||
      match.order.some(n => !Number.isInteger(n) || n < 0 || n >= match.names.length)) return null
  const players = match.names.map((name, id) => ({
    id, name, ball: id + 1, wins: 0, played: 0, streak: 0, best: 0
  }))
  const order = match.order.slice()
  const rounds = []
  for (const entry of match.winners) {
    const id = Number(entry)
    const side = order.indexOf(id)
    if (side !== 0 && side !== 1) return null
    const winner = players[id]
    const loser = players[order[1 - side]]
    winner.wins++
    winner.played++
    winner.streak++
    winner.best = Math.max(winner.streak, winner.best)
    loser.played++
    loser.streak = 0
    const rest = match.limit > 0 && winner.streak === match.limit
    rounds.push({ num: rounds.length + 1, winner: winner.name, loser: loser.name, streak: winner.streak, rest })
    // The loser queues first. At three players this lets the loser face the only waiting player.
    order.push(loser.id)
    if (rest) {
      winner.streak = 0
      order.splice(0, 2)
      order.push(winner.id)
    } else order[1 - side] = order.splice(2, 1)[0]
  }
  const ranking = players.slice().sort((a, b) => b.wins - a.wins || b.best - a.best || a.id - b.id)
  ranking.forEach((p, i) => {
    const prior = ranking[i - 1]
    p.rank = prior && prior.wins === p.wins && prior.best === p.best ? prior.rank : i + 1
  })
  const lineup = order.map(id => players[id])
  return {
    pair: lineup.slice(0, 2), waiting: lineup.slice(2), ranking, count: rounds.length,
    rule: match.limit ? '连胜 ' + match.limit + ' 局休息' : '胜者留台',
    last: rounds[rounds.length - 1] || null, rounds: rounds.reverse()
  }
}

module.exports = { limits, sizeOptions, defaultName, create, standings }
