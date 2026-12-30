// 卡片上的「重新整理」等按鈕：postback 資料裡帶著當初查詢的位置，按下後不用再傳一次位置
// 資料格式：action=bus&lat=25.047800&lng=121.517000&city=Taichung&r=3&sort=cheap&line=307&stop=1234&h=2
// city 是 TDX 縣市代碼；r 是查詢半徑（公里）；sort 是停車場的排序方式；line 是指定的公車路線；
// stop 是只看某個公車站牌的全部路線（站牌的代號）；h 是汽車停車場要估算停幾小時的停車費。後面六個都可省略
// 天氣另外有 name（地名）、area（國家或縣市）、osm（地名是從 OpenStreetMap 查到的），用來顯示在卡片上
import { CITY_CODES } from './tdx.js'
import { isSafeRouteName, normalizeRoute } from './routeQuery.js'

// parking 汽車停車場、motor 機車停車場、bus 公車、street 路邊停車格、
// weather 天氣、line 直接查某條公車路線（一定要有 line）
const ACTIONS = ['parking', 'motor', 'bus', 'street', 'weather', 'line']
export const RADII = [1, 3, 5]
// cheap 最便宜、available 只看有空位、charging 只看有充電樁（只有汽車停車場）；沒有就是照距離
export const SORTS = ['cheap', 'available', 'charging']
// 停車費試算可以選的時數（小時）
export const PARKING_HOURS = [1, 2, 3, 5, 8]
// 站位、站牌、路線的代號：英數字與 -_
const isId = (text) => /^[\w-]{1,40}$/.test(text ?? '')

// 天氣的地名：按鈕資料最多 300 字，中文編碼後一個字是 9 個字元，所以要限制長度
const MAX_NAME = 14
const MAX_AREA = 11
const placeParams = ({ name, area, osm }) => ({
  ...(name ? { name: name.slice(0, MAX_NAME) } : {}),
  ...(area ? { area: area.slice(0, MAX_AREA) } : {}),
  ...(osm ? { osm: '1' } : {}),
})

// 產生按鈕的 postback action；displayText 會以使用者的名義顯示在聊天室
// query 是 { latitude, longitude, city, radius, sort, route, stop, hours }，天氣還有 { name, area, osm }
export const refreshAction = (action, query, displayText, label = '重新整理') => {
  const { latitude, longitude, city, radius, sort, route, stop, hours } = query
  return {
    type: 'postback',
    label,
    displayText,
    data: new URLSearchParams({
      action,
      lat: latitude.toFixed(6),
      lng: longitude.toFixed(6),
      ...(city ? { city } : {}),
      ...(radius ? { r: String(radius) } : {}),
      ...(sort ? { sort } : {}),
      ...(route ? { line: route } : {}),
      ...(stop ? { stop } : {}),
      // 停車費試算只有汽車停車場才有
      ...(hours && action === 'parking' ? { h: String(hours) } : {}),
      ...(action === 'weather' ? placeParams(query) : {}),
    }).toString(),
  }
}

// 放在訊息下方的快速回覆按鈕
export const quickReplyItem = (action) => ({ type: 'action', action })

// 查詢失敗或太久時的回覆：說明文字，加上「再查一次」按鈕（用同樣的位置與條件重新查詢）
// 不知道查詢的位置時（不應該發生）只回覆文字
export const retryReply = (text, action, query) => {
  if (!Number.isFinite(query?.latitude) || !Number.isFinite(query?.longitude)) return text
  return {
    type: 'text',
    text,
    quickReply: { items: [quickReplyItem(refreshAction(action, query, '再查一次', '再查一次'))] },
  }
}

// 解析 postback 資料；格式不對（例如被竄改）時回傳 null
export const parseRefresh = (data) => {
  const params = new URLSearchParams(data)
  const action = params.get('action')
  const lat = params.get('lat')
  const lng = params.get('lng')
  // 只接受一般的小數；空字串或空白用 Number() 轉換會變成 0，不能直接轉
  const isNumber = (text) => /^-?\d{1,3}(\.\d{1,8})?$/.test(text ?? '')
  if (!ACTIONS.includes(action) || !isNumber(lat) || !isNumber(lng)) return null

  const latitude = Number(lat)
  const longitude = Number(lng)
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null

  // 縣市只接受已知的代碼，不認得就當作沒有
  const city = CITY_CODES.includes(params.get('city')) ? params.get('city') : null
  // 半徑與排序也只接受固定的值
  const radius = RADII.includes(Number(params.get('r'))) ? Number(params.get('r')) : null
  const sort = SORTS.includes(params.get('sort')) ? params.get('sort') : null
  // 路線名稱只接受文字、數字、括號（也會放進 TDX 的查詢條件）
  const line = params.get('line')
  const route = line && isSafeRouteName(line) ? normalizeRoute(line) : null
  if (action === 'line' && !route) return null
  // 只看某個站牌的全部路線（公車才有）
  const stop = action === 'bus' && isId(params.get('stop')) ? params.get('stop') : null
  // 停車費試算的時數（汽車停車場才有），只接受固定的值
  const h = Number(params.get('h'))
  const hours = action === 'parking' && PARKING_HOURS.includes(h) ? h : null
  // 天氣的地名只用來顯示
  const place = action === 'weather' && {
    name: (params.get('name') ?? '').slice(0, MAX_NAME),
    area: (params.get('area') ?? '').slice(0, MAX_AREA),
    osm: params.get('osm') === '1',
  }
  return {
    action,
    location: {
      ...{ latitude, longitude, city, radius, sort, route },
      ...(stop ? { stop } : {}),
      ...(hours ? { hours } : {}),
      ...(place || {}),
    },
  }
}

// ---- 公車卡片上點路線：看這條路線的詳細 ----
// 資料格式：action=route&area=Taichung&route=TXG12&dir=0&stop=TXG11631&sub=TXG12
// area 是 tpe（臺北市）、ntpc（新北市）、TDX 縣市代碼或 InterCity（公路客運）；sub 是 TDX 的子路線，可省略
const ROUTE_AREAS = ['tpe', 'ntpc', ...CITY_CODES, 'InterCity']

export const routeAction = ({ area, route, dir, stop, sub }, displayText, label = '路線詳細') => {
  return {
    type: 'postback',
    label,
    displayText,
    data: new URLSearchParams({
      action: 'route',
      area,
      route,
      dir,
      stop,
      ...(sub ? { sub } : {}),
    }).toString(),
  }
}

// 解析路線詳細的 postback 資料；格式不對時回傳 null
export const parseRoute = (data) => {
  const params = new URLSearchParams(data)
  const [area, route, dir, stop, sub] = ['area', 'route', 'dir', 'stop', 'sub'].map((name) =>
    params.get(name),
  )
  if (params.get('action') !== 'route' || !ROUTE_AREAS.includes(area)) return null
  if (!isId(route) || !isId(stop) || !['0', '1'].includes(dir)) return null
  if (sub !== null && !isId(sub)) return null
  return { area, route, dir, stop, sub }
}
