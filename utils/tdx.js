import axios from 'axios'
import { recordFailure, recordSuccess, registerSource, taipeiTime } from './sourceStatus.js'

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
export class TdxUnavailableError extends Error {
  // reason：busy（排隊太久）、budget（今天的用量已達上限）、quota（本月額度可能用完）、nokey
  constructor(message, reason) {
    super(message)
    this.reason = reason
  }
}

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

// ---- 每月額度：每天的用量上限 ----
// 基礎會員每月 3 點：1,500 次呼叫或 150 MB 各算 1 點。這裡把用量換算成「單位」：1 次呼叫算 1，1 MB 算 10
// 每月抓 4,000 單位（約 2.7 點，留一點緩衝），平均每天 DAILY_UNITS；當天用完就停到隔天，避免月中就把額度用光
// 用量只記在記憶體，伺服器重新啟動就歸零（伺服器保持清醒時只有部署新版本才會重新啟動，見 utils/keepAwake.js）
const MONTHLY_UNITS = 4000
export const DAILY_UNITS = Math.floor(MONTHLY_UNITS / 30)
// 額外的功能（公路客運、路邊停車格、路線詳細）最多用到每天上限的 60%，剩下的留給一般查詢
const EXTRA_SHARE = 0.6
// 用到每天上限的 80% 時，在伺服器紀錄提醒一次
const WARN_SHARE = 0.8
// 收到 403（可能是當月額度用完）後，暫停呼叫 1 小時，不要一直重試
const BLOCK_MS = 60 * 60 * 1000

const taipeiDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' })
const usage = { day: '', calls: 0, units: 0, warned: false, blockedUntil: 0 }

const rollDay = () => {
  const day = taipeiDay.format(new Date())
  if (usage.day !== day) Object.assign(usage, { day, calls: 0, units: 0, warned: false })
}

// 目前的用量，給紀錄與測試用
export const tdxUsage = () => {
  rollDay()
  return { day: usage.day, calls: usage.calls, units: Math.round(usage.units), limit: DAILY_UNITS }
}

// GET /health 顯示的 TDX 狀態：有沒有設定金鑰、今天的用量；收到 403 暫停呼叫時，pausedUntil 是暫停到幾點
export const tdxStatus = () => ({
  configured: hasTdxKey(),
  ...tdxUsage(),
  pausedUntil: Date.now() < usage.blockedUntil ? taipeiTime(usage.blockedUntil) : null,
})

const checkBudget = (priority) => {
  rollDay()
  if (Date.now() < usage.blockedUntil) {
    throw new TdxUnavailableError('TDX 暫停使用中（可能是本月額度已用完）', 'quota')
  }
  const limit = DAILY_UNITS * (priority === 'extra' ? EXTRA_SHARE : 1)
  if (usage.units >= limit) throw new TdxUnavailableError('今天的 TDX 用量已達上限', 'budget')
}

const recordUsage = (path, bytes) => {
  rollDay()
  usage.calls += 1
  usage.units += 1 + (bytes / 1e6) * 10
  console.log(
    `TDX ${path}（${Math.round(bytes / 1000)} KB），今天 ${usage.calls} 次、${Math.round(usage.units)}/${DAILY_UNITS} 單位`,
  )
  if (!usage.warned && usage.units >= DAILY_UNITS * WARN_SHARE) {
    usage.warned = true
    console.warn(`TDX 今天的用量已達上限的 ${WARN_SHARE * 100}%，用完後雙北以外的查詢會停到明天`)
  }
}

// ---- 每分鐘 5 次：排隊 ----
// 伺服器啟動時先取得權杖，第一次查詢少等一次（取得權杖不算在資料呼叫次數裡）
export const warmUpTdx = async () => {
  if (!hasTdxKey()) return
  await getToken().catch((error) => console.error('TDX 權杖取得失敗', error.message))
}

// 最近送出的時間；一次只安排一個請求，安排好就換下一個
const sentAt = []
// TDX 回應標頭說這一分鐘已經用完時（例如伺服器剛重新啟動，不知道之前用了幾次），等到這個時間
let coolDownUntil = 0
let queue = Promise.resolve()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// wait 是 false 時不排隊：沒有空的名額就直接放棄，不拖慢查詢
const takeSlot = (wait) => {
  const slot = queue.then(async () => {
    const now = Date.now()
    while (sentAt.length > 0 && now - sentAt[0] >= RATE_WINDOW_MS) sentAt.shift()
    const delay = Math.max(
      sentAt.length < RATE_LIMIT ? 0 : sentAt[0] + RATE_WINDOW_MS - now,
      coolDownUntil - now,
    )
    if (delay > (wait ? MAX_WAIT_MS : 0)) {
      throw new TdxUnavailableError('TDX 查詢太多，排隊太久', 'busy')
    }
    if (delay > 0) await sleep(delay)
    sentAt.push(Date.now())
  })
  queue = slot.catch(() => {})
  return slot
}

// 依回應標頭校正：這一分鐘剩 0 次時，等到重新計算
const syncRateLimit = (headers = {}) => {
  if (headers['ratelimit-remaining'] === '0') {
    const reset = Number(headers['ratelimit-reset'])
    if (reset > 0) coolDownUntil = Date.now() + reset * 1000
  }
}

// 呼叫 TDX API；params 是 OData 參數（例如 $filter、$select）
// priority：'core' 是一般查詢；'extra' 是額外的功能，只能用到每天上限的一部分
// wait：名額用完時要不要排隊；順便抓的資料（例如公路客運）不排隊，直接略過
// 抓取成功或失敗都記下來，顯示在 GET /health；沒有金鑰、用量已達上限這類沒有真的呼叫的情況不算
export const TDX_SOURCE = '交通部 TDX'
if (hasTdxKey()) registerSource(TDX_SOURCE)
export const tdxGet = async (path, params = {}, { priority = 'core', wait = true } = {}) => {
  if (!hasTdxKey()) throw new TdxUnavailableError('沒有設定 TDX 金鑰', 'nokey')
  checkBudget(priority)
  await takeSlot(wait)
  try {
    const data = await send(path, params)
    recordSuccess(TDX_SOURCE)
    return data
  } catch (error) {
    recordFailure(TDX_SOURCE, error)
    throw error
  }
}

// 送出請求；權杖失效時換新的再試一次，429、403 改成看得懂原因的錯誤
const send = async (path, params) => {
  const request = async () => {
    const response = await axios.get(API_URL + path, {
      params: { ...params, $format: 'JSON' },
      headers: { Authorization: `Bearer ${await getToken()}`, 'Accept-Encoding': 'gzip' },
      timeout: TIMEOUT_MS,
    })
    syncRateLimit(response.headers)
    recordUsage(path, JSON.stringify(response.data).length)
    return response.data
  }
  try {
    return await request()
  } catch (error) {
    const status = error.response?.status
    syncRateLimit(error.response?.headers)
    // 權杖失效：換新的再試一次（同一個名額）
    if (status === 401 && token) {
      token = null
      return await request()
    }
    if (status === 429) throw new TdxUnavailableError('TDX 查詢太多（429）', 'busy')
    // 403 可能是當月額度用完
    if (status === 403) {
      usage.blockedUntil = Date.now() + BLOCK_MS
      console.warn('TDX 回應 403，可能是本月額度已用完，暫停呼叫 1 小時')
      throw new TdxUnavailableError('TDX 暫時無法使用（403）', 'quota')
    }
    throw error
  }
}

// 查不到 TDX 資料時回覆的原因
const REASONS = {
  busy: '（查詢的人比較多）',
  budget: '（今天的免費查詢次數已用完，明天會恢復）',
  quota: '（本月的免費額度可能已用完）',
}
export const tdxUnavailableText = (what, error) => {
  const reason = error instanceof TdxUnavailableError ? (REASONS[error.reason] ?? '') : ''
  return `${what}暫時查不到${reason}，請稍後再試`
}

// 公車資料的路徑：市區公車在各縣市底下，公路客運是 InterCity
export const busPath = (kind, area) => {
  return area === 'InterCity' ? `/v2/Bus/${kind}/InterCity` : `/v2/Bus/${kind}/City/${area}`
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
