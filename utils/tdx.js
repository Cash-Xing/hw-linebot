import axios from 'axios'

// 交通部 TDX 運輸資料流通服務：用來查詢雙北以外的停車場與公車
// 使用免費的基礎會員：每個金鑰每分鐘最多 5 次、每月 3 點（一般資料約 4,500 次），用完就停到下個月
// 費用與限制：https://tdx.transportdata.tw/pricing
// 使用 TDX 的資料要標示來源與平臺標章（TDX_ATTRIBUTION、TDX_LOGO_URL）
const TOKEN_URL =
  'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token'
const API_URL = 'https://tdx.transportdata.tw/api/basic'
const TIMEOUT_MS = 15 * 1000
// 每分鐘 5 次的限制：60 秒內最多送出 5 次（多留 1 秒緩衝）
const RATE_LIMIT = 5
const RATE_WINDOW_MS = 61 * 1000
// 排隊最多等這麼久；再久就放棄，避免超過 LINE 的回覆期限
const MAX_WAIT_MS = 20 * 1000

export const TDX_ATTRIBUTION = '資料來源：交通部 TDX 平臺'
export const TDX_LOGO_URL = 'https://tdx.transportdata.tw/images/tdxlogo.png'

// 排隊太久或額度用完時拋出，讓查詢改回覆「暫時查不到」
export class TdxUnavailableError extends Error {}

export const hasTdxKey = () => Boolean(process.env.TDX_CLIENT_ID && process.env.TDX_CLIENT_SECRET)

// 縣市中文名稱（地址裡的寫法）與 TDX 的縣市代碼；雙北由臺北市、新北市自己的開放資料提供
const CITIES = [
  ['臺北市', 'Taipei', 'Taipei City'],
  ['新北市', 'NewTaipei', 'New Taipei City'],
  ['桃園市', 'Taoyuan', 'Taoyuan City'],
  ['臺中市', 'Taichung', 'Taichung City'],
  ['臺南市', 'Tainan', 'Tainan City'],
  ['高雄市', 'Kaohsiung', 'Kaohsiung City'],
  ['基隆市', 'Keelung', 'Keelung City'],
  ['新竹市', 'Hsinchu', 'Hsinchu City'],
  ['新竹縣', 'HsinchuCounty', 'Hsinchu County'],
  ['苗栗縣', 'MiaoliCounty', 'Miaoli County'],
  ['彰化縣', 'ChanghuaCounty', 'Changhua County'],
  ['南投縣', 'NantouCounty', 'Nantou County'],
  ['雲林縣', 'YunlinCounty', 'Yunlin County'],
  ['嘉義市', 'Chiayi', 'Chiayi City'],
  ['嘉義縣', 'ChiayiCounty', 'Chiayi County'],
  ['屏東縣', 'PingtungCounty', 'Pingtung County'],
  ['宜蘭縣', 'YilanCounty', 'Yilan County'],
  ['花蓮縣', 'HualienCounty', 'Hualien County'],
  ['臺東縣', 'TaitungCounty', 'Taitung County'],
  ['金門縣', 'KinmenCounty', 'Kinmen County'],
  ['澎湖縣', 'PenghuCounty', 'Penghu County'],
  ['連江縣', 'LienchiangCounty', 'Lienchiang County'],
]
export const CITY_CODES = CITIES.map(([, code]) => code)
export const DOUBLE_TAIPEI = ['Taipei', 'NewTaipei']
export const cityName = (code) => CITIES.find(([, c]) => c === code)?.[0] ?? ''

// 從地址找出縣市，回傳 TDX 縣市代碼；找不到時回傳 null
// LINE 位置訊息的地址依手機語言可能是中文（「100台灣台北市中正區…」）或英文（「…, Taipei City, Taiwan」）
export const detectCity = (address) => {
  if (!address) return null
  const text = address.replace(/台/g, '臺').replace(/桃園縣/g, '桃園市')
  let found = null
  let foundAt = Infinity
  for (const [zh, code, en] of CITIES) {
    // 取最前面出現的縣市（例如英文的 New Taipei City 也包含 Taipei City，要以較前面的為準）
    for (const name of [zh, en]) {
      const at = text.indexOf(name)
      if (at !== -1 && at < foundAt) {
        found = code
        foundAt = at
      }
    }
  }
  return found
}

// 取得存取權杖，有效期間內重複使用（TDX 的權杖約可用 1 天）
let token = null
const getToken = async () => {
  if (token && Date.now() < token.expiresAt) return token.value
  const { data } = await axios.post(
    TOKEN_URL,
    new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.TDX_CLIENT_ID,
      client_secret: process.env.TDX_CLIENT_SECRET,
    }),
    { timeout: TIMEOUT_MS },
  )
  // 提早 5 分鐘換新的
  token = { value: data.access_token, expiresAt: Date.now() + (data.expires_in - 300) * 1000 }
  return token.value
}

// 最近送出的時間；一次只安排一個請求，安排好就換下一個
const sentAt = []
let queue = Promise.resolve()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const takeSlot = () => {
  const slot = queue.then(async () => {
    const now = Date.now()
    while (sentAt.length > 0 && now - sentAt[0] >= RATE_WINDOW_MS) sentAt.shift()
    const wait = sentAt.length < RATE_LIMIT ? 0 : sentAt[0] + RATE_WINDOW_MS - now
    if (wait > MAX_WAIT_MS) throw new TdxUnavailableError('TDX 查詢太多，排隊太久')
    if (wait > 0) await sleep(wait)
    sentAt.push(Date.now())
  })
  queue = slot.catch(() => {})
  return slot
}

// 呼叫 TDX API；params 是 OData 參數（例如 $filter、$select）
export const tdxGet = async (path, params = {}) => {
  if (!hasTdxKey()) throw new TdxUnavailableError('沒有設定 TDX 金鑰')
  await takeSlot()
  const request = async () =>
    axios.get(API_URL + path, {
      params: { ...params, $format: 'JSON' },
      headers: { Authorization: `Bearer ${await getToken()}`, 'Accept-Encoding': 'gzip' },
      timeout: TIMEOUT_MS,
    })
  try {
    return (await request()).data
  } catch (error) {
    const status = error.response?.status
    // 權杖失效：換新的再試一次（同一個名額）
    if (status === 401 && token) {
      token = null
      return (await request()).data
    }
    // 429 是超過頻率限制；403 可能是當月額度用完
    if (status === 429 || status === 403) {
      throw new TdxUnavailableError(`TDX 暫時無法使用（${status}）`)
    }
    throw error
  }
}

// OData 的經緯度範圍條件，例如 StopPosition/PositionLat ge 24.1 and …
export const boundsFilter = (field, { south, north, west, east }) => {
  return [
    `${field}/PositionLat ge ${south.toFixed(6)}`,
    `${field}/PositionLat le ${north.toFixed(6)}`,
    `${field}/PositionLon ge ${west.toFixed(6)}`,
    `${field}/PositionLon le ${east.toFixed(6)}`,
  ].join(' and ')
}

// OData 的「其中一個」條件，例如 StopUID eq 'A' or StopUID eq 'B'；ID 只允許英數字與 -_
export const anyOfFilter = (field, ids) => {
  return ids
    .filter((id) => /^[\w-]+$/.test(id))
    .map((id) => `${field} eq '${id}'`)
    .join(' or ')
}

// 為了讓附近的查詢可以共用快取，把位置對齊到約 2 公里的格子，抓「格子加上查詢半徑」範圍內的資料
const CELL_DEGREES = 0.02
export const cellBounds = ({ latitude, longitude }, radiusKm) => {
  const cellLat = Math.floor(latitude / CELL_DEGREES)
  const cellLng = Math.floor(longitude / CELL_DEGREES)
  const marginLat = radiusKm / 111
  const marginLng = radiusKm / (111 * Math.cos((latitude * Math.PI) / 180))
  return {
    key: `${cellLat}:${cellLng}`,
    south: cellLat * CELL_DEGREES - marginLat,
    north: (cellLat + 1) * CELL_DEGREES + marginLat,
    west: cellLng * CELL_DEGREES - marginLng,
    east: (cellLng + 1) * CELL_DEGREES + marginLng,
  }
}

// 簡單的快取：key → { value, at }；超過上限時刪掉最早存的
export const createCache = (ttl, limit = 500) => {
  const entries = new Map()
  return {
    get: (key) => {
      const entry = entries.get(key)
      return entry && Date.now() - entry.at < ttl ? entry.value : undefined
    },
    set: (key, value) => {
      entries.delete(key)
      entries.set(key, { value, at: Date.now() })
      if (entries.size > limit) entries.delete(entries.keys().next().value)
    },
  }
}
