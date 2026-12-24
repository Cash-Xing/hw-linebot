import { createCache } from './cached.js'
import { countryName, findCity, isCountry, normalize } from './cities.js'
import { geocode, pickPlaces, searchOsm } from './geocode.js'

// 查天氣用的地名：全世界都可以查（停車場、公車的地名查詢只找台灣，見 utils/geocode.js）
// 1. 常用城市直接有座標（utils/cities.js）
// 2. 台灣的地點：知名度夠高的才算，不然「慕尼黑」會找到台灣的餐廳；
//    同名時以台灣為主，例如「板橋」「松山」日本也有，「中山」中國也有
// 3. 全世界的地點

const MIN_LOCAL_IMPORTANCE = 0.3
// 全世界的結果裡，台灣的地點加分，例如「墾丁」
const TAIWAN_BONUS = 0.2
// 名稱對不上的結果，知名度要夠高才採用（見 matchesName）
const MIN_UNMATCHED_IMPORTANCE = 0.4
// 天氣不用分那麼細：這個距離內的算同一個地點
const SAME_LOCAL_KM = 20
const SAME_WORLD_KM = 50
// 知名度比第一個低很多的不列出，例如「溫哥華」不用問是不是美國華盛頓州的溫哥華
const MIN_WORLD_RATIO = 0.8

// OpenStreetMap 規定查詢結果要快取
const CACHE_MS = 24 * 60 * 60 * 1000
const cache = createCache(CACHE_MS, 1000)

// 香港、澳門在地圖資料裡的國家代碼是 cn，要從 ISO 3166-2 分辨
const countryCodeOf = ({ country_code: code, 'ISO3166-2-lvl3': region } = {}) => {
  return /^CN-(HK|MO)$/.exec(region ?? '')?.[1] ?? code
}
// 有好幾種寫法時（例如「纽约州;紐約州」）簡體在前，取第二個
const stateOf = ({ state = '' } = {}) => {
  const names = state.split(/\s*[;/]\s*/)
  return names[1] ?? names[0]
}

const toPlace = (place) => {
  const code = countryCodeOf(place.address)
  const country = countryName(code)
  return {
    latitude: Number(place.lat),
    longitude: Number(place.lon),
    country,
    // 同一個國家有好幾個同名的地點時，加上州或省來分辨
    label: [country, stateOf(place.address)].filter(Boolean).join('・'),
    importance: (Number(place.importance) || 0) + (code === 'tw' ? TAIWAN_BONUS : 0),
  }
}

// 地圖上的名稱與各種別名（各國語言、舊稱），有沒有一個和輸入的字對得上
// 找不到完全符合的地點時，OpenStreetMap 會回傳只有幾個字相同的地點，例如找「尼加拉瀑布」會得到「內華達瀑布」
const variantsOf = (text) => text.split(/\s*[;/]\s*/).filter((name) => name.length >= 2)
const matchesName = (query, place) => {
  const text = normalize(query).toLowerCase()
  const names = [place.name, ...Object.values(place.namedetails ?? {})].flatMap((value) => {
    return variantsOf(value ?? '').map((name) => normalize(name).toLowerCase())
  })
  // 輸入的字可以比較長，例如「德國海德堡」
  return names.some((name) => name.startsWith(text) || text.includes(name))
}

const searchWorld = async (query) => {
  const results = await searchOsm(query, { namedetails: 1 })
  // 整個國家的範圍太大，查出來會是國土中心的天氣，請使用者改輸入城市；沒有國家的是海洋或整個洲
  const found = results.filter((place) => {
    return place.addresstype !== 'country' && place.address?.country_code
  })
  const matched = found.filter((place) => matchesName(query, place))
  // 都對不上時（例如地圖上只有簡體的「布莱顿」）只用第一個，並顯示地圖上的名稱，讓使用者看得出找到的是哪裡
  if (matched.length === 0) {
    const [top] = found
    if (!top || top.importance < MIN_UNMATCHED_IMPORTANCE) return []
    const { latitude, longitude, country } = toPlace(top)
    const names = variantsOf(top.name)
    return [{ latitude, longitude, name: names[1] ?? names[0] ?? query, area: country }]
  }

  const places = matched.map(toPlace).sort((a, b) => b.importance - a.importance)
  const picked = pickPlaces(places, { sameKm: SAME_WORLD_KM, minRatio: MIN_WORLD_RATIO })
  return picked.map(({ latitude, longitude, country, label }) => {
    const isUnique = picked.filter((other) => other.country === country).length === 1
    const area = isUnique ? country : label
    // 地圖上的名稱常是簡體或當地文字，所以直接用使用者輸入的名稱
    return { latitude, longitude, name: query, area: area === query ? '' : area }
  })
}

// 名稱要對得上，不然「美國」會找到「景美國中」：
// 名稱的開頭是輸入的字（「阿里山」→「阿里山鄉」），或輸入的字包含名稱（「花蓮玉里」→「玉里鎮」）
const isNamed = (query, name) => {
  const [text, found] = [query, name].map(normalize)
  return found.startsWith(text) || text.includes(found.replace(/[區鄉鎮市村里站]$/, ''))
}

const searchLocal = async (query) => {
  const found = (await geocode(query)).filter((place) => {
    return place.importance >= MIN_LOCAL_IMPORTANCE && isNamed(query, place.name)
  })
  return pickPlaces(found, { sameKm: SAME_LOCAL_KM }).map((place) => {
    const { latitude, longitude, name, area } = place
    return { latitude, longitude, name, area: area === name ? '' : area }
  })
}

// 回傳找到的地點 [{ latitude, longitude, name, area, district, label, osm }]，最符合的在前面；找不到時回傳空陣列
// area 是國家或縣市行政區；osm 為 true 時要標示地點資料的來源。服務出錯時拋出錯誤
export const findWorldPlaces = async (text) => {
  const query = text.trim().replace(/\s+/g, ' ')
  const city = findCity(query)
  if (city) return [{ ...city, osm: false }]
  // 沒有列在 cities.js 的國家：範圍太大，請使用者改輸入城市
  if (isCountry(query)) return []

  const saved = cache.get(query)
  if (saved) return saved
  let places = await searchLocal(query)
  if (places.length === 0) places = await searchWorld(query)
  const result = places.map((place) => ({
    ...place,
    // 給使用者選地點時顯示（router.js 的 askPlace）
    district: place.area,
    label: place.area ? `${place.name}（${place.area}）` : place.name,
    osm: true,
  }))
  cache.set(query, result)
  return result
}
