const store = require('./store')

const tabs = ['eight', 'nine', 'snooker', 'draw', 'history']
let lastTabTheme = false

function chrome(night, wide, result) {
  const frontColor = night || wide ? '#ffffff' : '#000000'
  const backgroundColor = night || wide ? '#101b19' : '#f5f6f2'
  const fail = () => {}
  if (wx.setNavigationBarColor) wx.setNavigationBarColor({ frontColor, backgroundColor, fail })
  if (wx.setBackgroundColor) wx.setBackgroundColor({ backgroundColor, fail })
  if (result || lastTabTheme === night) return
  if (wx.setTabBarStyle) {
    wx.setTabBarStyle({
      color: night ? '#a6bab0' : '#74817b',
      selectedColor: night ? '#8ce5bf' : '#007653',
      backgroundColor: night ? '#1b2c28' : '#ffffff',
      borderStyle: night ? 'black' : 'white',
      fail
    })
  }
  if (wx.setTabBarItem) {
    tabs.forEach((name, index) => wx.setTabBarItem({
      index, selectedIconPath: 'assets/tabs/' + name + (night ? '-night' : '-on') + '.png', fail
    }))
  }
  lastTabTheme = night
}

function refresh(page) {
  const night = store.read('appearance') === 'night'
  if (page.data.night !== night) page.setData({ night })
  chrome(night, page.data.wide, page.data.backButton)
}

function toggleTheme() {
  store.write('appearance', this.data.night ? 'day' : 'night')
  refresh(this)
}

module.exports = { refresh, toggleTheme }
