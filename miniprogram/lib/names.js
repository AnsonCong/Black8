const { cleanName } = require('./game')

// 文本仅在确认时写回对局。键盘完成和按钮点击走同一条路径。
module.exports = {
  editName(e) {
    const index = Number(e.currentTarget.dataset.index)
    const name = this.data.names[index]
    if (name === undefined) return
    this.setData({ panel: 'name', nameIndex: index, draftName: name })
  },
  typeName(e) {
    this.setData({ draftName: e.detail.value })
  },
  saveName() {
    if (this.data.panel !== 'name') return
    const names = this.data.names.slice()
    const { nameIndex, draftName } = this.data
    names[nameIndex] = cleanName(draftName, nameIndex)
    this.applyNames(names)
    this.closePanel()
  }
}
