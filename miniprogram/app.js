const store = require('./lib/store')
const api = require('./lib/online')

App({
  onShow() {
    api.warmup()
  },
  onHide() {
    api.onBackground()
    store.flush()
  }
})
