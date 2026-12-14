const store = require('./lib/store')

App({
  onHide() {
    store.flush()
  }
})
