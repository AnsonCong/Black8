const store = require('./lib/store')
const api = require('./lib/online')

App({
  onHide() {
    api.recheckPrivacy()
    store.flush()
  }
})
