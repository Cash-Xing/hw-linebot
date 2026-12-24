import axios from 'axios'
import { recordFailure, recordSuccess, registerSource } from './sourceStatus.js'
import { distance } from './distance.js'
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

// 一次最多抓這麼多個地點，找出名稱相同、位置不同的地點讓使用者選
const SEARCH_LIMIT = 8
// 最多讓使用者選這麼多個；1 公里內、或名稱與行政區都相同的算同一個地點
export const MAX_CHOICES = 4
const SAME_PLACE_KM = 1
// 知名度（importance）不到第一個結果一半的地點不列出，例如「公館」不用列出宜蘭的公館村
const MIN_IMPORTANCE_RATIO = 0.5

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

// 地圖資料的分類（category/type）轉成給使用者看的種類，用來分辨同名的地點
const isStation = ({ category, type }) => {
  return (
    (category === 'railway' && ['station', 'stop', 'halt'].includes(type)) ||
    (category === 'building' && type === 'train_station') ||
    (category === 'public_transport' && type === 'station')
  )
}
const kindOf = (place) => {
  const { category, type } = place
  if (isStation(place)) return '車站'
  if (['bus_stop', 'bus_station'].includes(type)) return '公車站'
  if (category === 'highway') return '道路'
  if (category === 'place' || category === 'boundary') return '地區'
  if (category === 'shop') return '商店'
  if (category === 'tourism') return '景點'
  return ''
}

// 行政區（例如「士林區」「壯圍鄉」）：桃園市這類的資料裡 suburb 是「里」，行政區在 town
export const districtOf = (address = {}) => {
  const names = [address.town, address.suburb, address.city_district, address.county_district]
  return names.find((name) => /[區鄉鎮市]$/.test(name ?? '') && name !== address.city) ?? ''
}

// 抓取成功或失敗都記下來，顯示在 GET /health
export const GEOCODE_SOURCE = 'OpenStreetMap 地名查詢'
registerSource(GEOCODE_SOURCE)

// 只找台灣的地點，優先找雙北範圍內的
const TAIWAN_ONLY = { countrycodes: 'tw', viewbox: VIEWBOX }

// 查 OpenStreetMap，回傳原始的結果；options 是查詢範圍等條件，預設只找台灣
// 查天氣時找全世界（見 utils/worldPlaces.js），也要經過這裡，才會一起排隊
export const searchOsm = async (query, options = TAIWAN_ONLY) => {
  try {
    const { data } = await throttled(() =>
      axios.get(NOMINATIM_URL, {
        params: {
          q: query,
          format: 'jsonv2',
          limit: SEARCH_LIMIT,
          addressdetails: 1,
          'accept-language': 'zh-TW',
          ...options,
        },
        headers: { 'User-Agent': USER_AGENT },
        timeout: TIMEOUT_MS,
      }),
    )
    recordSuccess(GEOCODE_SOURCE)
    return data
  } catch (error) {
    recordFailure(GEOCODE_SOURCE, error)
    throw error
  }
}

// 回傳找到的地點 [{ latitude, longitude, name, district, area, label, kind, city, importance, station }]
const search = async (query) => {
  const data = await searchOsm(query)
  return data.map((place) => {
    // 顯示給使用者確認的名稱，例如「板橋車站（新北市板橋區）」
    const { address = {} } = place
    const district = districtOf(address)
    const area = `${address.city ?? address.county ?? ''}${district}`
    const name = place.name || place.display_name.split(',')[0]
    return {
      latitude: Number(place.lat),
      longitude: Number(place.lon),
      name,
      district: district || (address.city ?? address.county ?? ''),
      area,
      label: area && area !== name ? `${name}（${area}）` : name,
      kind: kindOf(place),
      station: isStation(place),
      importance: Number(place.importance) || 0,
      // TDX 縣市代碼，用來查雙北以外的資料
      city: detectCity(address.city ?? address.county ?? place.display_name),
    }
  })
}

// 「中山站」「捷運市政府站」這種車站名稱：地圖上的捷運站名稱沒有「站」字（例如「中山」），
// 直接找會找到其他地點（例如臺中的中山站公車站、臺北市政府警察局），要另外用「中山」找車站
// 「板橋車站」「臺北轉運站」這種名稱本身就有「站」，不用另外找
const stationStem = (query) => {
  if (/(車|轉運)站$/.test(query)) return null
  return /^(?:捷運)?(.+?)站$/.exec(query)?.[1] ?? null
}

const findPlaces = async (query) => {
  let results = await search(query)
  const stem = stationStem(query)
  const isNamedStation = (place) => place.station && [query, stem].includes(place.name)
  if (stem && !results.some(isNamedStation)) {
    const stations = (await search(stem)).filter(isNamedStation).map((place) => {
      if (place.name.endsWith('站')) return place
      const name = `${place.name}站`
      return { ...place, name, label: place.label.replace(place.name, name) }
    })
    // 例如「中山站」：捷運中山站在前，再來是名稱完全相同的其他地點（臺中的中山站公車站）
    if (stations.length > 0) {
      results = [...stations, ...results.filter((place) => place.name === query)]
    }
  }
  return pickPlaces(results)
}

// 從找到的地點裡挑出不同的地點，最多 MAX_CHOICES 個；第一個是最符合的
// sameKm 內的算同一個地點；知名度不到第一個的 minRatio 倍的不列出
export const pickPlaces = (
  results,
  { sameKm = SAME_PLACE_KM, minRatio = MIN_IMPORTANCE_RATIO } = {},
) => {
  const top = results[0]
  if (!top) return []
  const picked = []
  for (const place of results) {
    if (place.importance < top.importance * minRatio) continue
    const isSame = picked.some((other) => {
      return (
        other.label === place.label ||
        distance(other.latitude, other.longitude, place.latitude, place.longitude, 'K') <= sameKm
      )
    })
    if (!isSame) picked.push(place)
    if (picked.length === MAX_CHOICES) break
  }
  return picked
}

// 回傳找到的地點 [{ latitude, longitude, label, city, … }]，最符合的在前面；找不到時回傳空陣列
// 有好幾個時（例如「新光三越」有好幾家分店）讓使用者選；服務出錯時拋出錯誤
export const geocode = async (text) => {
  const query = text.trim().replace(/\s+/g, ' ')
  const saved = cache.get(query)
  if (
    saved &&
    Date.now() - saved.at < (saved.places.length > 0 ? FOUND_CACHE_MS : NOT_FOUND_CACHE_MS)
  ) {
    return saved.places
  }

  let places = await findPlaces(query)
  // 地圖的門牌資料不完整，完整地址找不到時，拿掉門牌號碼再找一次（找到路段）
  const withoutNumber = query.replace(/\d+(-\d+)?號.*$/, '').trim()
  if (places.length === 0 && withoutNumber && withoutNumber !== query) {
    places = (await findPlaces(withoutNumber)).slice(0, 1)
  }

  cache.delete(query)
  cache.set(query, { places, at: Date.now() })
  // 超過上限時，刪掉最早存進來的
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value)
  return places
}
