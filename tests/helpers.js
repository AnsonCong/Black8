const path = require('node:path')
const root = path.resolve(__dirname, '../miniprogram')

function mockDevice(disk = new Map()) {
  const events = []
  global.wx = {
    getStorageSync(key) { return structuredClone(disk.get(key)) },
    setStorageSync(key, value) { disk.set(key, structuredClone(value)) },
    getWindowInfo: () => ({ statusBarHeight: 44 }),
    getMenuButtonBoundingClientRect: () => ({ top: 50, height: 32 }),
    showModal: options => { events.push(['modal', options]); options.success?.({ confirm: wx.confirmed !== false }) },
    setKeepScreenOn: ({ keepScreenOn }) => events.push(['awake', keepScreenOn]),
    showToast: ({ title }) => events.push(['toast', title]),
    vibrateShort: () => events.push(['vibrate']),
    switchTab: ({ url }) => events.push(['switchTab', url]),
    navigateTo: ({ url }) => events.push(['navigateTo', url]),
    redirectTo: ({ url }) => events.push(['redirectTo', url]),
    navigateBack: () => events.push(['back']),
    hideTabBar: () => events.push(['hideTabBar']),
    showTabBar: () => events.push(['showTabBar'])
  }
  global.getCurrentPages = () => [1, 2]
  return { disk, events }
}

function launch(route, query = {}) {
  let page
  global.Page = definition => {
    page = {
      ...definition,
      data: structuredClone(definition.data),
      setData(values, done) {
        for (const [key, value] of Object.entries(values)) {
          if (value === undefined) throw new TypeError(route + ' 不能向 setData 传入 undefined 字段 ' + key)
          const names = key.split('.')
          const leaf = names.pop()
          const target = names.reduce((obj, name) => obj[name], this.data)
          target[leaf] = structuredClone(value)
        }
        if (done) done()
      }
    }
  }
  const file = require.resolve(path.join(root, route))
  delete require.cache[file]
  require(file)
  page.onLoad?.(query)
  page.onShow?.()
  return page
}

function restart() {
  for (const file of Object.keys(require.cache)) {
    if (file.startsWith(root + path.sep)) delete require.cache[file]
  }
}

const tap = dataset => ({ currentTarget: { dataset } })
function chooseAgreements(page, ...value) {
  page.changeAgreements({ detail: { value } })
}
module.exports = { mockDevice, launch, restart, tap, root, chooseAgreements }
