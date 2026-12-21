import axios from 'axios'
import { detectCity } from './tdx.js'

// 把使用者輸入的地名轉成座標，使用 OpenStreetMap 的 Nominatim（免費、不用金鑰）
// 必須遵守使用規範：https://operations.osmfoundation.org/policies/nominatim/
// - 全部使用者加起來每秒最多 1 次查詢：下面用排隊的方式，每次查詢至少間隔 1.1 秒
// - 結果必須快取，不能一直重複查同一個地名
// - 要用 User-Agent 表明程式身分（不能用套件預設值）
// - 回覆要標示資料來源（OSM_ATTRIBUTION）
// - 只在使用者送出地名時查詢，不能做邊打字邊提示的自動完成
// 服務可能隨時被要求停止，出錯時要讓使用者改用傳送位置
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search'
const USER_AGENT = 'hw-linebot/1.0 (LINE bot for nearby parking and bus lookup)'
const MIN_INTERVAL_MS = 1100
const TIMEOUT_MS = 10 * 1000
// 雙北的範圍，查詢時優先找這個範圍內的地點（範圍外的仍然找得到）
const VIEWBOX = '121.28,25.30,122.01,24.67'
// 找到的結果快取 7 天、找不到的快取 1 天；最多存 1000 個地名
const FOUND_CACHE_MS = 7 * 24 * 60 * 60 * 1000
const NOT_FOUND_CACHE_MS = 24 * 60 * 60 * 1000
const CACHE_LIMIT = 1000
export const MAX_QUERY_LENGTH = 50

export const OSM_ATTRIBUTION = '地點資料 © OpenStreetMap 貢獻者'

const cache = new Map()
let queue = Promise.resolve()
let lastRequestAt = 0

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 一次只送一個請求，並且和上一個請求至少間隔 MIN_INTERVAL_MS
const throttled = (request) => {
  const run = queue.then(async () => {
    const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now()
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()
    return request()
  })
  // 失敗也不能卡住後面的請求
  queue = run.catch(() => {})
  return run
}

const search = async (query) => {
  const { data } = await throttled(() =>
    axios.get(NOMINATIM_URL, {
      params: {
        q: query,
        format: 'jsonv2',
        countrycodes: 'tw',
        limit: 1,
        addressdetails: 1,
        'accept-language': 'zh-TW',
        viewbox: VIEWBOX,
      },
      headers: { 'User-Agent': USER_AGENT },
      timeout: TIMEOUT_MS,
    }),
  )
  const place = data[0]
  if (!place) return null

  // 顯示給使用者確認的名稱，例如「板橋車站（新北市板橋區）」
  const { address = {} } = place
  const area = `${address.city ?? address.county ?? ''}${address.suburb ?? address.town ?? ''}`
  const name = place.name || place.display_name.split(',')[0]
  return {
    latitude: Number(place.lat),
    longitude: Number(place.lon),
    label: area && area !== name ? `${name}（${area}）` : name,
    // TDX 縣市代碼，用來查雙北以外的資料
    city: detectCity(address.city ?? address.county ?? place.display_name),
  }
}

// 回傳 { latitude, longitude, label, city }，找不到時回傳 null；服務出錯時拋出錯誤
export const geocode = async (text) => {
  const query = text.trim().replace(/\s+/g, ' ')
  const saved = cache.get(query)
  if (saved && Date.now() - saved.at < (saved.place ? FOUND_CACHE_MS : NOT_FOUND_CACHE_MS)) {
    return saved.place
  }

  let place = await search(query)
  // 地圖的門牌資料不完整，完整地址找不到時，拿掉門牌號碼再找一次（找到路段）
  const withoutNumber = query.replace(/\d+(-\d+)?號.*$/, '').trim()
  if (!place && withoutNumber && withoutNumber !== query) place = await search(withoutNumber)

  cache.delete(query)
  cache.set(query, { place, at: Date.now() })
  // 超過上限時，刪掉最早存進來的
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value)
  return place
}
