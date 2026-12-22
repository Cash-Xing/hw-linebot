import { refreshAction } from './refresh.js'

// 使用者輸入查詢指令後，等他傳位置；超過 10 分鐘就失效
const WAIT_MS = 10 * 60 * 1000
const waiting = new Map()

// 使用者上次查詢的位置，24 小時內可以直接再用；只存在記憶體，伺服器重啟後就清掉
const LAST_LOCATION_MS = 24 * 60 * 60 * 1000
const lastLocations = new Map()

export const rememberLocation = (userId, { latitude, longitude, city }) => {
  const now = Date.now()
  // 順便清掉過期的位置，避免越存越多
  for (const [id, saved] of lastLocations) {
    if (now - saved.time >= LAST_LOCATION_MS) lastLocations.delete(id)
  }
  lastLocations.set(userId, { location: { latitude, longitude, city }, time: now })
}

// 記住使用者接下來傳的位置（或地名）是要查哪一種資料（例如 parking、bus）
// extra 是查詢的其他條件，例如 { route: '307' }
export const expectLocation = (userId, kind, extra = {}) => {
  waiting.set(userId, { kind, route: extra.route ?? null, time: Date.now() })
}

export const lastLocation = (userId) => {
  const saved = lastLocations.get(userId)
  return saved && Date.now() - saved.time < LAST_LOCATION_MS ? saved.location : null
}

// 請使用者傳送位置
export const askLocation = async (event, kind, text, extra = {}) => {
  try {
    expectLocation(event.source.userId, kind, extra)
    const items = [{ type: 'action', action: { type: 'location', label: '傳送位置' } }]
    // 24 小時內查過的話，多一個按鈕直接用上次的位置查詢，不用再開地圖
    const location = lastLocation(event.source.userId)
    if (location) {
      items.push({
        type: 'action',
        action: {
          ...refreshAction(kind, { ...location, ...extra }, '用上次的位置查詢'),
          label: '用上次的位置',
        },
      })
    }
    await event.reply({ type: 'text', text, quickReply: { items } })
  } catch (error) {
    console.error(error)
  }
}

// 回傳 { kind, route }；沒有或已過期就回傳 null
const validRequest = (request) => {
  return request && Date.now() - request.time < WAIT_MS
    ? { kind: request.kind, route: request.route }
    : null
}

// 查看這位使用者是否正在等待傳位置（不清除等待狀態），用來判斷輸入的文字是不是地名
export const peekLocationRequest = (userId) => validRequest(waiting.get(userId))

// 取得這位使用者在傳位置前是在查什麼，並清除等待狀態
export const takeLocationRequest = (userId) => {
  const request = waiting.get(userId)
  waiting.delete(userId)
  return validRequest(request)
}

// 不知道使用者要查什麼時，請他先選擇查詢項目
export const askQueryType = async (event) => {
  try {
    await event.reply({
      type: 'text',
      text: '請先選擇要查詢的項目，再傳送位置',
      quickReply: {
        items: ['查詢附近汽車停車場', '查詢附近機車停車場', '查詢附近公車'].map((text) => {
          return { type: 'action', action: { type: 'message', label: text, text } }
        }),
      },
    })
  } catch (error) {
    console.error(error)
  }
}
