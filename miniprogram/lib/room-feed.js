const api = require('./online')

// One foreground room per page. Notifications contain only revisions. Fetch private data separately.
function follow(roomId, onRoom, onConnection, onTerminal, onPresence) {
  const scope = api.identity().accountScope
  const prefix = '/rooms/' + roomId
  let alive = true
  let activeSocket
  let connecting = false
  let inFlight = null
  let again = false
  let revision = 0
  let announced = 0
  let lastMessage = 0
  let lastDownload = 0
  let lastPresence = 0
  let lastSend = 0
  let nextAttempt = 0
  let failures = 0
  let timer
  const current = () => alive && api.identity() && api.identity().accountScope === scope
  const request = (method, suffix) => api.call(method, prefix + suffix, undefined, undefined, scope)
  const status = () => announced > revision ? '同步中' : lastMessage ? '已同步' : '定时同步'

  function stop() {
    alive = false
    clearInterval(timer)
    const ws = activeSocket
    activeSocket = null
    if (ws) ws.close({})
  }

  async function pull(force = false) {
    if (!alive) return
    if (inFlight) {
      again = true
      return inFlight
    }
    lastDownload = Date.now()
    const task = request('GET', force ? '' : '?afterRevision=' + revision)
      .then(snapshot => {
        if (!current() || snapshot.roomId !== roomId || snapshot.revision < revision) return
        if (!snapshot.unchanged) {
          onRoom(snapshot)
          revision = snapshot.revision
        }
        if (alive) onConnection(status())
        if (snapshot.state === 'FINISHED') stop()
      })
      .catch(err => {
        if (!alive) return
        if (['ACCOUNT', 'ACCOUNT_GONE', 'CONSENT', 'CLOSED', 'NOT_FOUND', 'AUTH'].includes(err.code)) {
          stop()
          onTerminal(err)
        } else onConnection('重连中')
      })
      .finally(() => {
        inFlight = null
        if (again && alive) {
          again = false
          pull()
        }
      })
    inFlight = task
    return task
  }

  function retry() {
    if (!alive) return
    nextAttempt = Date.now() + Math.min(30000, 2000 * Math.pow(2, failures++))
    lastMessage = 0
    onConnection('定时同步')
  }

  async function connect() {
    if (!alive || activeSocket || connecting || Date.now() < nextAttempt) return
    connecting = true
    try {
      const grant = await request('POST', '/ws-tickets')
      if (!current()) return
      const ws = await api.socket()
      if (!current()) { ws.close({}); return }
      activeSocket = ws
      const connectedAt = Date.now()
      lastSend = connectedAt
      let authenticated = false
      const lost = () => {
        if (activeSocket !== ws || !alive) return
        activeSocket = null
        retry()
        // The service closes a subscription when its seat is released, including report generation.
        pull(true)
      }
      const sendTicket = () => {
        if (authenticated || activeSocket !== ws || !alive) return
        authenticated = true
        ws.send({ data: JSON.stringify({ ticket: grant.ticket }), fail: lost })
      }
      ws.onOpen(sendTicket)
      ws.onMessage(message => {
        if (!current() || activeSocket !== ws) return
        let update
        try { update = JSON.parse(message.data) } catch (err) { return }
        if (!update || !Number.isSafeInteger(update.revision) || update.revision < 1) return
        lastMessage = Date.now()
        failures = 0
        // A notification can overtake an earlier GET. The socket alone cannot certify the displayed score.
        announced = Math.max(announced, update.revision)
        onConnection(status())
        if (announced > revision) pull()
      })
      ws.onClose(lost)
      ws.onError(() => { lost(); ws.close({}) })
      if (ws.readyState === 1) sendTicket()
    } catch (err) { retry() }
    finally { connecting = false }
  }

  function tick() {
    if (!alive) return
    const now = Date.now()
    if (activeSocket && now - (lastMessage || lastSend) > (lastMessage ? 25000 : 6500)) {
      const ws = activeSocket
      activeSocket = null
      retry()
      ws.close({})
    }
    if (!activeSocket) connect()
    if (activeSocket && lastMessage && now - lastSend >= 10000) {
      lastSend = now
      activeSocket.send({ data: 'ping', fail() {} })
    }
    if (!inFlight && now - lastDownload >= (lastMessage && announced <= revision ? 30000 : 2000)) pull()
    if (now - lastPresence > 25000) {
      lastPresence = now
      request('POST', '/presence').then(p => {
        if (current() && onPresence) onPresence(p.canClaim)
      }).catch(() => {})
    }
  }

  timer = setInterval(tick, 1000)
  pull(true)
  tick()
  return { pull, stop }
}

module.exports = { follow }
