const test = require('node:test')
const assert = require('node:assert/strict')
const { launch, mockDevice, restart } = require('./helpers')
const thumbnails = require('../miniprogram/lib/avatars')

const raw = '/9j/QUJDRA=='
const saved = 'data:image/jpeg;base64,' + raw
const another = 'data:image/jpeg;base64,/9j/VUZXWA=='
const choose = { detail: { avatarUrl: 'wxfile://tmp_fixture' } }
const first = 'a'.repeat(36)
const second = 'b'.repeat(36)

function install(t) {
  restart()
  t.after(restart)
  const { disk } = mockDevice()
  wx.canIUse = feature => feature === 'button.open-type.chooseAvatar'
  wx.getAppBaseInfo = () => ({ SDKVersion: '3.16.2' })
  wx.compressImage = o => o.success({ tempFilePath: 'compressed' })
  wx.getFileSystemManager = () => ({
    readFile(o) {
      assert.equal(o.filePath, 'compressed')
      assert.equal(o.encoding, 'base64')
      o.success({ data: raw })
    }
  })
  return disk
}

test('头像选填，旧版微信或能力不可用时能保留原昵称和头像', t => {
  install(t)
  assert.equal(thumbnails.supported(), true)
  wx.getAppBaseInfo = () => ({ SDKVersion: '2.24.4' })
  assert.equal(thumbnails.supported(), false)
  const page = launch('page/me/index')
  page.openProfile({ accountScope: 'user', nickname: '青竹', avatar: saved })
  page.chooseAvatar(choose)
  assert.equal(page.data.profileAvatar, saved)
  assert.equal(page.data.profileName, '青竹')
  assert.equal(page.data.avatarChange, '')
  page.closeAccount()
  assert.equal(page.data.profileAvatar, '')
  assert.equal(page._savedPhoto, '')
  assert.equal(thumbnails.image('https://example.org/avatar.png'), '')
  page.onUnload()
})

test('头像只在保存资料时上传，取消不改图，修改昵称不清图，移除可撤销', async t => {
  const disk = install(t)
  const writes = []
  const api = require('../miniprogram/lib/online')
  let profile = { accountScope: 'u1', nickname: '小满' }
  api.profile = async () => ({ ...profile })
  api.rename = async (name, photo, scope) => {
    writes.push({ name, photo, scope })
    profile.nickname = name
    if (photo !== undefined) profile.avatar = photo ? saved : ''
  }
  const page = launch('page/me/index')
  const edit = () => {
    page._accountNext = me => page.present(me)
    page.openProfile(profile)
  }
  const save = nickname => page.submitNickname({ detail: { value: { nickname } } })
  edit()
  page.chooseAvatar(choose)
  page.closeAccount()
  assert.equal(writes.length, 0)
  edit()
  page.chooseAvatar(choose)
  assert.equal(page.data.profileAvatar, choose.detail.avatarUrl)
  await save('青竹')
  assert.deepEqual(writes[0], { name: '青竹', photo: raw, scope: 'u1' })
  assert.equal(page.data.me.avatar, saved)
  assert.equal(page.data.profileAvatar, '')
  edit()
  page.removeAvatar()
  assert.equal(page.data.avatarChange, 'remove')
  page.removeAvatar()
  assert.equal(page.data.profileAvatar, saved)
  await save('北风')
  assert.equal(writes[1].photo, undefined)
  edit()
  page.removeAvatar()
  await save('北风')
  assert.equal(writes[2].photo, '')
  assert.equal(page.data.me.avatar, '')
  assert.equal(page.data.me.mark, '北')
  assert.equal(JSON.stringify([...disk]).includes(raw), false)
  page.onUnload()
})

test('图片只上传压缩结果，过大时降采样，处理失败不上传原文件或路径', async t => {
  install(t)
  const sizes = []
  wx.compressImage = o => {
    sizes.push(o.compressedWidth)
    o.success({ tempFilePath: 'resized' })
  }
  wx.getFileSystemManager = () => ({
    readFile(o) { o.success({ data: sizes.length === 1 ? raw.repeat(3000) : raw }) }
  })
  assert.equal(await thumbnails.prepare('wxfile://tmp_fixture'), raw)
  assert.deepEqual(sizes, [128, 96])
  wx.compressImage = o => o.fail({ errMsg: 'private local path' })
  await assert.rejects(thumbnails.prepare('private'), /头像处理失败/)
  const page = launch('page/me/index')
  page.openProfile({ accountScope: 'user', nickname: '青竹', avatar: saved })
  page.chooseAvatar(choose)
  await page.submitNickname({ detail: { value: { nickname: '青竹' } } })
  assert.match(page.data.accountError, /头像处理失败/)
  assert.equal(page.data.accountBusy, false)
  page.removeAvatar()
  assert.equal(page.data.profileAvatar, saved)
  assert.equal(page.data.avatarChange, '')
  page.onUnload()
})

test('房间只拉取有变化的头像，迟到的请求不能覆盖换座、移除、离桌和历史战报', async () => {
  const requests = []
  const page = { data: { seatAvatars: {} }, _visible: true, setData(data) { Object.assign(this.data, data) } }
  const load = (room, seat, version) => new Promise(resolve => requests.push({ room, seat, version, resolve }))
  const sync = (version, id = 'one', state = 'PLAYING') => thumbnails.syncRoom(page, {
    roomId: id, state, seats: [{ seat: 1 }, { seat: 2, proxy: true }], avatarVersions: { 1: version, 2: first }
  }, load)
  const reply = async (i, photo) => { requests[i].resolve({ avatar: photo }); await Promise.resolve() }
  sync(first)
  sync(first)
  assert.equal(requests.length, 1)
  sync(second)
  await reply(1, another)
  await reply(0, saved)
  assert.deepEqual(page.data.seatAvatars, { 1: another })
  sync(second)
  assert.equal(requests.length, 2)
  sync(null)
  assert.deepEqual(page.data.seatAvatars, {})
  sync(first)
  sync(first, 'two')
  await reply(2, saved)
  assert.deepEqual(page.data.seatAvatars, {})
  await reply(3, another)
  assert.deepEqual(page.data.seatAvatars, { 1: another })
  sync(first, 'two', 'FINISHED')
  assert.deepEqual(page.data.seatAvatars, {})
  sync(first)
  thumbnails.clearRoom(page)
  await reply(4, saved)
  assert.deepEqual(page.data.seatAvatars, {})
})
