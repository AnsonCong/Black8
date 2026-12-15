// WeChat checks chooseAvatar selections before the callback. Resizing needs SDK 2.26.0.
const MAX_BASE64 = 24 * 1024

function supported() {
  try {
    const info = wx.getAppBaseInfo ? wx.getAppBaseInfo() : wx.getSystemInfoSync()
    const [major, minor] = info.SDKVersion.split('.').map(Number)
    return (major > 2 || (major === 2 && minor >= 26)) &&
      !!(wx.compressImage && wx.getFileSystemManager && wx.canIUse('button.open-type.chooseAvatar'))
  } catch (err) { return false }
}

function image(value) {
  return typeof value === 'string' && value.length <= MAX_BASE64 + 32 &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(value) ? value : ''
}

function resized(src, side, quality) {
  return new Promise((resolve, reject) => {
    wx.compressImage({
      src, compressedWidth: side, compressedHeight: side, quality,
      success: res => resolve(res.tempFilePath), fail: reject
    })
  })
}

function readPhoto(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath, encoding: 'base64', success: res => resolve(res.data), fail: reject
    })
  })
}

async function prepare(src) {
  // Never upload a file path or send an original when resizing fails.
  try {
    for (const [size, quality] of [[128, 80], [96, 62]]) {
      const path = await resized(src, size, quality)
      if (!path) break
      const raw = await readPhoto(path)
      if (typeof raw === 'string' && raw.length <= MAX_BASE64 && /^(?:\/9j\/|iVBORw0KGgo)/.test(raw)) return raw
    }
  } catch (err) { /* do not expose local file names */ }
  throw new Error('头像处理失败，请重新选择或只保存昵称')
}

function clearRoom(page) {
  page._roomPhotos = null
  if (page.data.seatAvatars && Object.keys(page.data.seatAvatars).length) page.setData({ seatAvatars: {} })
}

// Only the displayed room can keep thumbnails. A changed seat, closed table or late response
// must never display a former member's avatar on the new seat or in a historical report.
function syncRoom(page, room, load) {
  if (!page._visible || room.local || !['WAITING', 'PLAYING', 'REVIEW'].includes(room.state) ||
      !room.avatarVersions) return clearRoom(page)
  const old = page._roomPhotos
  const entries = {}
  const photos = {}
  for (const member of room.seats) {
    const seat = member.seat
    const version = room.avatarVersions[seat]
    if (member.proxy || !version || !/^[a-f0-9-]{36}$/.test(version)) continue
    const previous = old && old.id === room.roomId && old.entries[seat]
    if (previous && previous.version === version) {
      entries[seat] = previous
      if (previous.url) photos[seat] = previous.url
      continue
    }
    const entry = entries[seat] = { version }
    load(room.roomId, seat, version).then(result => {
      const active = page._roomPhotos
      if (!active || !page._visible || active.entries[seat] !== entry) return
      entry.url = image(result && result.avatar)
      if (entry.url) page.setData({ seatAvatars: { ...page.data.seatAvatars, [seat]: entry.url } })
    }).catch(() => {
      // Leave initials in place. Retry at the next room update, without blocking scoring.
      const active = page._roomPhotos
      if (active && active.entries[seat] === entry) delete active.entries[seat]
    })
  }
  page._roomPhotos = { id: room.roomId, entries }
  const visible = page.data.seatAvatars || {}
  if (Object.keys(visible).some(k => visible[k] !== photos[k])) page.setData({ seatAvatars: photos })
}

module.exports = { supported, image, prepare, clearRoom, syncRoom }
