// 交通部 TDX 的停車資料：雙北以外的路外停車場，以及路邊停車格（路段）
// 兩種的抓法相同，每次查詢約 2 次呼叫：
// 1. 附近的點：以約 2 公里的格子為單位抓（快取一天，附近的查詢可以共用）
// 2. 最近幾個點的剩餘車位（每個點快取 1 分鐘）
import { distance } from '../utils/distance.js'
import { createCache } from '../utils/cached.js'
import { anyOfFilter, boundsFilter, cellBounds, cityName, hasTdxKey, tdxGet } from '../utils/tdx.js'

const PLACES_CACHE_MS = 24 * 60 * 60 * 1000
const SPACES_CACHE_MS = 60 * 1000
// 只查最近的這幾個點的剩餘車位，控制條件長度與資料量
const SPACES_LIMIT = 20

// 汽車位（SpaceType 1）；AvailableSpaces 是負數代表未知或非營業時段
const carOf = (availabilities) => availabilities?.find((space) => space.SpaceType === 1)
const availableOf = (car) => (car && car.AvailableSpaces >= 0 ? car.AvailableSpaces : null)

// ---- 路外停車場（雙北以外）----

// 臺中市的名稱是「東區-民營-Lalaport(南館)P」這種格式，整理成「Lalaport(南館)停車場」
const tidyName = (name) => {
  const match = /^[^-]{1,4}區-[^-]{1,6}-(.+?)P$/.exec(name)
  return match ? `${match[1]}停車場` : name
}

const CAR_PARKS = {
  label: '停車場',
  priority: 'core',
  places: {
    cache: createCache(PLACES_CACHE_MS),
    path: '/v1/Parking/OffStreet/CarPark',
    position: 'CarParkPosition',
    select: 'CarParkID,CarParkName,CarParkPosition,Address,FareDescription,EVRechargingAvailable',
    list: 'CarParks',
    map: (value) => {
      const name = value.CarParkName?.Zh_tw
      if (!value.CarParkPosition?.PositionLat || !name) return null
      // 沒有即時車位的縣市判斷不出有沒有汽車位，先用名稱略過機車停車場
      if (/機車/.test(name) && !/汽車/.test(name)) return null
      return {
        id: value.CarParkID,
        name: tidyName(name),
        address: value.Address ?? '',
        payment: value.FareDescription ?? '',
        // 總車位要從剩餘車位資料取得；沒有即時資料的停車場不知道總車位
        total: null,
        // TDX 的停車場資料沒有營業時間（要另外呼叫才拿得到，不抓）
        hours: '',
        charging: value.EVRechargingAvailable === 1,
        lat: value.CarParkPosition.PositionLat,
        lng: value.CarParkPosition.PositionLon,
        source: 'tdx',
      }
    },
  },
  spaces: {
    cache: createCache(SPACES_CACHE_MS, 5000),
    path: '/v1/Parking/OffStreet/ParkingAvailability',
    id: 'CarParkID',
    list: 'ParkingAvailabilities',
    // TDX 有提供即時剩餘車位的縣市（其他縣市只有基本資料，顯示「無即時資料」）
    cities: [
      'Taipei',
      'Taoyuan',
      'Taichung',
      'Tainan',
      'Kaohsiung',
      'Keelung',
      'ChanghuaCounty',
      'YunlinCounty',
      'PingtungCounty',
      'YilanCounty',
      'HualienCounty',
      'KinmenCounty',
    ],
    // 沒有汽車位的資料時，當作沒有即時資料
    read: (availabilities) => {
      const car = carOf(availabilities)
      return car ? { total: car.NumberOfSpaces, available: availableOf(car) } : null
    },
  },
}

// ---- 路邊停車格（只有使用者按「路邊停車格」時才查，雙北也用 TDX 的資料）----

// TDX 有路邊停車路段資料的縣市
const STREET_CITIES = [
  'Taipei',
  'NewTaipei',
  'Taoyuan',
  'Taichung',
  'Tainan',
  'Kaohsiung',
  'HsinchuCounty',
  'ChanghuaCounty',
  'PingtungCounty',
  'HualienCounty',
  'PenghuCounty',
]

export const hasStreetData = (city) => hasTdxKey() && STREET_CITIES.includes(city)

const SEGMENTS = {
  label: '路邊停車格',
  priority: 'extra',
  places: {
    cache: createCache(PLACES_CACHE_MS),
    path: '/v1/Parking/OnStreet/ParkingSegment',
    position: 'ParkingSegmentPosition',
    select:
      'ParkingSegmentID,ParkingSegmentName,RoadSection,ParkingSegmentPosition,FareDescription,HasChargingPoint',
    list: 'ParkingSegments',
    map: (value) => {
      if (!value.ParkingSegmentPosition?.PositionLat || !value.ParkingSegmentName?.Zh_tw) {
        return null
      }
      const { Start: start, End: end } = value.RoadSection ?? {}
      return {
        id: value.ParkingSegmentID,
        name: value.ParkingSegmentName.Zh_tw,
        // 路段的起訖，例如「民族路～康樂街」
        address: start && end ? `${start}～${end}` : (start ?? end ?? ''),
        payment: value.FareDescription ?? '',
        total: null,
        hours: '',
        charging: value.HasChargingPoint === 1,
        lat: value.ParkingSegmentPosition.PositionLat,
        lng: value.ParkingSegmentPosition.PositionLon,
        source: 'tdx',
      }
    },
  },
  spaces: {
    cache: createCache(SPACES_CACHE_MS, 5000),
    path: '/v1/Parking/OnStreet/ParkingSegmentAvailability',
    id: 'ParkingSegmentID',
    list: 'CurbParkingSegmentAvailabilities',
    // 有即時剩餘車位的縣市
    cities: [
      'Taipei',
      'NewTaipei',
      'Taoyuan',
      'Taichung',
      'Tainan',
      'Kaohsiung',
      'ChanghuaCounty',
      'PingtungCounty',
      'HualienCounty',
    ],
    // 有資料但沒有汽車位，是機車或其他車種專用的路段（總車位當作 0）
    read: (availabilities) => {
      if (!availabilities) return null
      const car = carOf(availabilities)
      return { total: car?.NumberOfSpaces ?? 0, available: availableOf(car) }
    },
  },
}

// ---- 共用的抓法 ----

// 附近的點：抓「所在的格子加上 radius 公里」範圍內的資料
const loadPlaces = async (kind, city, location, radius) => {
  const { cache, path, position, select, list, map } = kind.places
  const bounds = cellBounds(location, radius)
  const key = `${city}:${radius}:${bounds.key}`
  const saved = cache.get(key)
  if (saved) return saved

  const data = await tdxGet(
    `${path}/City/${city}`,
    { $filter: boundsFilter(position, bounds), $select: select },
    { priority: kind.priority },
  )
  const places = (data[list] ?? []).map(map).filter(Boolean)
  cache.set(key, places)
  return places
}

// 補上剩餘車位：每個點快取 { at, total, available }；沒有資料的存 { at: null }，1 分鐘內不再查
// 總車位是 0 的（沒有汽車位）標記為 noCar
const addSpaces = async (kind, city, places) => {
  const { cache, path, id, list, read } = kind.spaces
  const missing = places.filter((place) => cache.get(place.id) === undefined)
  if (missing.length > 0) {
    const data = await tdxGet(
      `${path}/City/${city}`,
      {
        $filter: anyOfFilter(
          id,
          missing.map((place) => place.id),
        ),
        $select: `${id},Availabilities`,
      },
      { priority: kind.priority },
    )
    const at = Date.now()
    const byId = new Map((data[list] ?? []).map((value) => [value[id], value.Availabilities]))
    for (const place of missing) {
      const spaces = read(byId.get(place.id))
      cache.set(place.id, spaces ? { at, ...spaces } : { at: null })
    }
  }
  return places.map((place) => {
    const spaces = cache.get(place.id)
    if (!spaces?.at) return place
    return {
      ...place,
      total: spaces.total,
      available: spaces.available,
      spacesAt: spaces.at,
      noCar: spaces.total === 0,
    }
  })
}

// radius 公里內最近的幾個點，照距離排，補上剩餘車位，略過沒有汽車位的
// 剩餘車位抓不到時，仍然列出（顯示「無即時資料」）；附近的點抓不到時拋出錯誤
const loadNearest = async (kind, city, location, radius) => {
  const { latitude, longitude } = location
  const nearby = (await loadPlaces(kind, city, location, radius))
    .map((place) => ({
      ...place,
      available: null,
      spacesAt: null,
      distance: distance(place.lat, place.lng, latitude, longitude, 'K'),
    }))
    .filter((place) => place.distance <= radius)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, SPACES_LIMIT)
  if (!kind.spaces.cities.includes(city)) return nearby
  const withSpaces = await addSpaces(kind, city, nearby).catch((error) => {
    console.error(`${cityName(city)}${kind.label}即時車位抓取失敗`, error.message)
    return nearby
  })
  return withSpaces.filter((place) => !place.noCar)
}

// city 是 TDX 的縣市代碼；location 是 { latitude, longitude }
export const loadTdxCarParks = (city, location, radius) => {
  return loadNearest(CAR_PARKS, city, location, radius)
}
export const loadStreetSegments = (city, location, radius) => {
  return loadNearest(SEGMENTS, city, location, radius)
}
