import proj4 from 'proj4'
import { parseEntrances, parseParks } from '../utils/parkXml.js'
import { distance } from '../utils/distance.js'
import { cached } from '../utils/cached.js'
import { getData, REALTIME_TIMEOUT_MS, STATIC_TIMEOUT_MS } from '../utils/http.js'
import { altText, formatDistance } from '../utils/format.js'
import templateParking, { parkingStatus } from '../templates/parking.js'
import { estimateFee, hourlyMidPrice } from '../utils/parkingFee.js'
import { spacesTrend } from '../utils/spacesTrend.js'
import { openState } from '../utils/serviceTime.js'
import { PARKING_HOURS, quickReplyItem, refreshAction, retryReply } from '../utils/refresh.js'
import { hasStreetData } from './street.js'
import {
  boundsFilter,
  anyOfFilter,
  cellBounds,
  cityName,
  createCache,
  DOUBLE_TAIPEI,
  hasTdxKey,
  tdxGet,
  tdxUnavailableText,
} from '../utils/tdx.js'

// 停車場的座標是 TWD97 (TM2) 平面座標，要先轉成經緯度才能算距離
proj4.defs(
  'EPSG:3826',
  '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
)

// 新北市：路外公共停車場基本資訊，以及路外公有停車場即時剩餘車位數（用 ID 對應）
const NTPC_PLACES_URL =
  'https://data.ntpc.gov.tw/api/datasets/b1464ef0-9c7c-4a6f-abf7-6bdf32847e68/json'
const NTPC_SPACES_URL =
  'https://data.ntpc.gov.tw/api/datasets/e09b35a5-a738-48cc-b0f5-570b67ad9c78/json'
// 臺北市：停車場資訊與剩餘停車位數（用 ID 對應）
// 同一個位置的 .json 與 .gz 檔已經停止更新，要用 .xml
const TPE_PLACES_URL = 'https://tcgbusfs.blob.core.windows.net/blobtcmsv/TCMSV_alldesc.xml'
const TPE_SPACES_URL = 'https://tcgbusfs.blob.core.windows.net/blobtcmsv/TCMSV_allavailable.xml'

const PAGE_SIZE = 1000
// 停車場基本資料很少變動，快取一天；剩餘車位約每分鐘更新，快取 1 分鐘
const PLACES_CACHE_MS = 24 * 60 * 60 * 1000
const SPACES_CACHE_MS = 60 * 1000
// 剩餘車位抓不到時，沿用 10 分鐘內的上一份（卡片上會顯示資料時間）
const SPACES_STALE_MS = 10 * 60 * 1000
// 抓取失敗後，這段時間內不再重抓，資料來源連不上時查詢不用每次都等逾時
const RETRY_MS = 60 * 1000
// 只顯示這個距離內的停車場；查不到時可以擴大到 EXPAND_KM
const NEARBY_KM = 3
const EXPAND_KM = 5
const SHOW_PLACES = 5

// 新北市的 API 每頁最多 1000 筆，一直抓到空頁為止
// 每抓到一頁就用 map 整理成需要的格式（回傳 null 的略過），不保留原始資料，省記憶體
const fetchNtpc = async (url, map, timeout) => {
  const rows = []
  for (let page = 0; ; page++) {
    const data = await getData(url, { params: { page, size: PAGE_SIZE }, timeout })
    if (data.length === 0) return rows
    for (const value of data) {
      const row = map(value)
      if (row) rows.push(row)
    }
  }
}

// 臺北市的 XML；只抓需要的欄位，值一律是字串，和新北市一致
const PLACE_FIELDS = [
  'ID',
  'AREA',
  'NAME',
  'ADDRESS',
  'PAYEX',
  'SERVICETIME',
  'TW97X',
  'TW97Y',
  'TOTALCAR',
  'TOTALMOTOR',
  'ChargingStation',
  'EntranceCoord',
]
const fetchTaipei = async (url, fields, timeout) => {
  const data = await getData(url, { responseType: 'text', timeout })
  return parseParks(data, fields)
}

// 統一整理成 { id, name, address, payment, totalCar, totalMotor, hours, charging, lat, lng, entrances }，
// 先轉好經緯度再快取。totalCar、totalMotor 是汽車與機車的總車位（數字）
// hours 是營業時間（原始寫法）；charging 是有沒有充電樁（新北市沒有這個資料，是 null）
// entrances 是入口座標 [{ lat, lng }]（只有臺北市有，沒有的話不放這個欄位）
const toPlace = (value, address) => {
  const [lng, lat] = proj4('EPSG:3826', 'EPSG:4326', [Number(value.TW97X), Number(value.TW97Y)])
  const entrances = parseEntrances(value.EntranceCoord, lat, lng)
  return {
    ...(entrances.length > 0 ? { entrances } : {}),
    id: value.ID,
    name: value.NAME,
    address,
    payment: value.PAYEX,
    totalCar: Number(value.TOTALCAR) || 0,
    totalMotor: Number(value.TOTALMOTOR) || 0,
    hours: value.SERVICETIME ?? '',
    // 臺北市的 ChargingStation 是充電樁數量
    charging: value.ChargingStation === undefined ? null : Number(value.ChargingStation) > 0,
    lat,
    lng,
  }
}

// 略過沒有座標，以及沒有汽車位也沒有機車位的停車場（例如大型車專用）
const hasSpaces = (value) => {
  return value.TW97X && value.TW97Y && (Number(value.TOTALCAR) > 0 || Number(value.TOTALMOTOR) > 0)
}

// 剩餘車位：負數（例如 -9）代表沒有提供即時車位；新北市沒有機車的即時車位
// 每座停車場整理成 { car, motor }（沒有即時車位的是 null）；at 是抓取時間，顯示在卡片上
const toCount = (text) => (/^\d+$/.test(String(text ?? '').trim()) ? Number(text) : null)
const toSpace = (value) => {
  const car = toCount(value.AVAILABLECAR)
  const motor = toCount(value.AVAILABLEMOTOR)
  return car === null && motor === null ? null : [value.ID, { car, motor }]
}
const toSpaces = (pairs) => ({ at: Date.now(), byId: new Map(pairs) })

// tdx 是 TDX 的縣市代碼：開放資料抓不到時，改查 TDX 的停車場資料
// 停車場基本資料一天更新一次；已經有資料時在背景更新，抓不到就繼續用舊的
const PLACES_OPTIONS = { background: true, retryMs: RETRY_MS }
const cities = [
  {
    name: '新北市',
    tdx: 'NewTaipei',
    loadPlaces: cached(
      async () => {
        return fetchNtpc(
          NTPC_PLACES_URL,
          (value) => (hasSpaces(value) ? toPlace(value, value.ADDRESS) : null),
          STATIC_TIMEOUT_MS,
        )
      },
      PLACES_CACHE_MS,
      { ...PLACES_OPTIONS, label: '新北市停車場資料' },
    ),
    fetchSpaces: async () => {
      return toSpaces(await fetchNtpc(NTPC_SPACES_URL, toSpace, REALTIME_TIMEOUT_MS))
    },
  },
  {
    name: '臺北市',
    tdx: 'Taipei',
    loadPlaces: cached(
      async () => {
        const rows = await fetchTaipei(TPE_PLACES_URL, PLACE_FIELDS, STATIC_TIMEOUT_MS)
        return rows.filter(hasSpaces).map((value) => {
          // 臺北市的地址沒有寫縣市與行政區，補上才看得出位置
          const address = /^(臺北市|台北市)/.test(value.ADDRESS)
            ? value.ADDRESS
            : `臺北市${value.AREA ?? ''}${value.ADDRESS ?? ''}`
          return toPlace(value, address)
        })
      },
      PLACES_CACHE_MS,
      { ...PLACES_OPTIONS, label: '臺北市停車場資料' },
    ),
    fetchSpaces: async () => {
      const rows = await fetchTaipei(
        TPE_SPACES_URL,
        ['ID', 'AVAILABLECAR', 'AVAILABLEMOTOR'],
        REALTIME_TIMEOUT_MS,
      )
      return toSpaces(rows.map(toSpace).filter(Boolean))
    },
  },
]

// ---- 空位變化（雙北）：記住最近一段時間的剩餘車位，算出例如「25 分鐘內少了 30 格」 ----
// 只存在記憶體，伺服器重新啟動（例如部署新版本、Render 休眠後）要重新累積，至少要 10 分鐘的資料才顯示
const TREND_WINDOW_MS = 30 * 60 * 1000
const TREND_MIN_MS = 10 * 60 * 1000
// 每隔這麼久才存一份，控制記憶體用量（1 分鐘就更新一次，全部存會太多）
const TREND_SAVE_MS = 4 * 60 * 1000
// 伺服器醒著時，每隔這麼久在背景抓一次剩餘車位，就算沒人查詢也能累積變化
export const TREND_POLL_MS = 5 * 60 * 1000

for (const city of cities) {
  city.history = []
  city.loadSpaces = cached(
    async () => {
      const spaces = await city.fetchSpaces()
      const last = city.history.at(-1)
      if (!last || spaces.at - last.at >= TREND_SAVE_MS) {
        city.history.push(spaces)
        // 只留下算變化用得到的部分
        while (spaces.at - city.history[0].at > TREND_WINDOW_MS + TREND_SAVE_MS)
          city.history.shift()
      }
      return spaces
    },
    SPACES_CACHE_MS,
    { staleMs: SPACES_STALE_MS, retryMs: RETRY_MS, label: `${city.name}剩餘車位` },
  )
}

// 用來比較的舊資料：30 分鐘內最舊、而且至少 10 分鐘前的那一份；沒有就回傳 null
const pastSpaces = (city, now) => {
  return (
    city.history.find(
      (saved) => now - saved.at <= TREND_WINDOW_MS && now - saved.at >= TREND_MIN_MS,
    ) ?? null
  )
}

// 先載入停車場基本資料，讓第一次查詢不用等太久
for (const city of cities) {
  city
    .loadPlaces()
    .catch((error) => console.error(`${city.name}停車場資料預先載入失敗`, error.message))
}

// 使用者按下查詢、還在選位置時先抓即時車位，傳來位置時就不用等；失敗時查詢會再抓一次
export const prefetchParking = () => {
  return Promise.allSettled(cities.map((city) => city.loadSpaces()))
}

// 某個城市的資料抓不到時，仍然回覆其他城市的結果；即時車位抓不到時顯示「無即時資料」
// vehicle 是 car（汽車）或 motor（機車）：只留有這種車位的停車場，available、total 是這種車位的數量
const loadCity = async (city, vehicle) => {
  const [places, spaces] = await Promise.all([
    city.loadPlaces(),
    city.loadSpaces().catch((error) => {
      console.error(`${city.name}即時車位資料抓取失敗`, error.message)
      return { at: null, byId: new Map() }
    }),
  ])
  const past = spaces.at ? pastSpaces(city, spaces.at) : null
  const minutes = past ? Math.round((spaces.at - past.at) / 60000) : 0
  const totalOf = (place) => (vehicle === 'motor' ? place.totalMotor : place.totalCar)
  return places
    .filter((place) => totalOf(place) > 0)
    .map((place) => {
      const available = spaces.byId.get(place.id)?.[vehicle] ?? null
      return {
        ...place,
        available,
        total: totalOf(place),
        spacesAt: spaces.at,
        trend: past
          ? spacesTrend(available, past.byId.get(place.id)?.[vehicle], totalOf(place), minutes)
          : null,
      }
    })
}

// ---- 雙北以外：交通部 TDX（每次查詢約 2 次呼叫：附近停車場、這些停車場的剩餘車位） ----
// 停車場基本資料以約 2 公里的格子快取一天；剩餘車位每座停車場快取 1 分鐘
const tdxPlacesCache = createCache(PLACES_CACHE_MS)
const tdxSpacesCache = createCache(SPACES_CACHE_MS, 5000)
// 只查最近的這幾座停車場的剩餘車位，控制條件長度與資料量
const TDX_SPACES_LIMIT = 20
// TDX 有提供即時剩餘車位的縣市（其他縣市只有基本資料，顯示「無即時資料」）
const TDX_SPACES_CITIES = [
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
]

// 臺中市的名稱是「東區-民營-Lalaport(南館)P」這種格式，整理成「Lalaport(南館)停車場」
const tidyName = (name) => {
  const match = /^[^-]{1,4}區-[^-]{1,6}-(.+?)P$/.exec(name)
  return match ? `${match[1]}停車場` : name
}

const loadTdxPlaces = async (city, location, radius) => {
  const bounds = cellBounds(location, radius)
  const key = `${city}:${radius}:${bounds.key}`
  const saved = tdxPlacesCache.get(key)
  if (saved) return saved

  const data = await tdxGet(`/v1/Parking/OffStreet/CarPark/City/${city}`, {
    $filter: boundsFilter('CarParkPosition', bounds),
    $select: 'CarParkID,CarParkName,CarParkPosition,Address,FareDescription,EVRechargingAvailable',
  })
  const places = (data.CarParks ?? [])
    .filter((value) => value.CarParkPosition?.PositionLat && value.CarParkName?.Zh_tw)
    // 沒有即時車位的縣市判斷不出有沒有汽車位，先用名稱略過機車停車場
    .filter(
      (value) => !/機車/.test(value.CarParkName.Zh_tw) || /汽車/.test(value.CarParkName.Zh_tw),
    )
    .map((value) => ({
      id: value.CarParkID,
      name: tidyName(value.CarParkName.Zh_tw),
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
    }))
  tdxPlacesCache.set(key, places)
  return places
}

// 補上剩餘車位（汽車位，SpaceType 1）；沒有汽車位的停車場（機車專用）標記為 noCar
const addTdxSpaces = async (city, places) => {
  if (!TDX_SPACES_CITIES.includes(city)) return places
  const missing = places.filter((place) => tdxSpacesCache.get(place.id) === undefined)
  if (missing.length > 0) {
    const data = await tdxGet(`/v1/Parking/OffStreet/ParkingAvailability/City/${city}`, {
      $filter: anyOfFilter(
        'CarParkID',
        missing.map((place) => place.id),
      ),
      $select: 'CarParkID,Availabilities',
    })
    const at = Date.now()
    const byId = new Map(
      (data.ParkingAvailabilities ?? []).map((value) => [value.CarParkID, value]),
    )
    for (const place of missing) {
      const car = byId.get(place.id)?.Availabilities?.find((space) => space.SpaceType === 1)
      tdxSpacesCache.set(
        place.id,
        car
          ? {
              at,
              total: car.NumberOfSpaces,
              available: car.AvailableSpaces >= 0 ? car.AvailableSpaces : null,
            }
          : { at: null, total: null, available: null },
      )
    }
  }
  return places.map((place) => {
    const spaces = tdxSpacesCache.get(place.id)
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

const loadTdxCity = async (city, location, radius) => {
  const { latitude, longitude } = location
  const nearby = (await loadTdxPlaces(city, location, radius))
    .map((place) => ({
      ...place,
      available: null,
      spacesAt: null,
      distance: distance(place.lat, place.lng, latitude, longitude, 'K'),
    }))
    .filter((place) => place.distance <= radius)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, TDX_SPACES_LIMIT)
  // 剩餘車位抓不到時，仍然列出停車場（顯示「無即時資料」）
  const withSpaces = await addTdxSpaces(city, nearby).catch((error) => {
    console.error(`${cityName(city)}即時車位資料抓取失敗`, error.message)
    return nearby
  })
  // 略過機車專用的停車場
  return withSpaces.filter((place) => !place.noCar)
}

// 車種：car 汽車、motor 機車。action 是按鈕用的查詢種類，name 用在回覆的文字
// 機車只有雙北的資料（TDX 的停車場只查汽車位）
const VEHICLES = {
  car: { action: 'parking', name: '汽車停車場' },
  motor: { action: 'motor', name: '機車停車場' },
}
const vehicleOf = (query) => (query.vehicle === 'motor' ? 'motor' : 'car')
// 縣市不知道（只查雙北）或在雙北，才有機車停車場的資料
const hasMotorData = (city) => !city || DOUBLE_TAIPEI.includes(city)

const isFull = (place) => place.available !== null && Number(place.available) === 0
// 現在是休息時間（只判斷每天固定時段的營業時間，見 utils/serviceTime.js）
const isClosed = (place) => place.open?.state === 'closed'
// 排在後面的程度：休息中的排最後，已滿的其次
const rank = (place) => (isClosed(place) ? 2 : isFull(place) ? 1 : 0)

// 通知與聊天列表的預覽文字，例如「板橋車站地下停車場（76 公尺）剩 318 格、市民廣場地下停車場（1.2 公里）已滿」
const summary = (places) => {
  return places
    .map((place) => {
      let spaces = `剩 ${place.available} 格`
      if (isClosed(place)) spaces = '休息中'
      else if (place.available === null || Number(place.available) === 0) {
        spaces = parkingStatus(place.available, place.total).text
      }
      return `${place.name}（${formatDistance(place.distance)}）${spaces}`
    })
    .join('、')
}

// 排序方式：預設休息中、已滿的排最後，其餘照距離；cheap 照每小時價格的中間值（抓不到價格的排後面，
// 有估算停車費時照停 hours 小時的估計價格）；
// available 只留確定有空位、而且不在休息時間的
// 估算停車費預設停幾小時，以及結果前面的說明
const DEFAULT_HOURS = 2
const ESTIMATE_NOTE =
  '停車費是依收費說明估算的：分時段、平假日價格不同時是一個範圍，未滿 1 小時等計費規則沒有算進去，實際以現場公告為準'
const SORT_NOTES = {
  cheap: '依每小時價格由低到高排列（分時段計費的取中間值，抓不到價格的排在後面）',
  available: '只列出目前確定有空位、不在休息時間的停車場',
}
const pickPlaces = (places, sort, hours = null) => {
  if (sort === 'available') {
    return places
      .filter((place) => Number(place.available) > 0 && !isClosed(place))
      .sort((a, b) => a.distance - b.distance)
  }
  if (sort === 'cheap') {
    const price = (place) => {
      if (!hours) return hourlyMidPrice(place.payment) ?? Infinity
      // 估計是一個範圍時（例如夜間便宜很多）取中間值，避免只有夜間便宜的排到前面
      const estimate = estimateFee(place.payment, hours)
      return estimate ? (estimate.low + estimate.high) / 2 : Infinity
    }
    return places.sort(
      (a, b) => rank(a) - rank(b) || price(a) - price(b) || a.distance - b.distance,
    )
  }
  return places.sort((a, b) => rank(a) - rank(b) || a.distance - b.distance)
}

// 結果下方的快速回覆：切換排序方式、看路邊停車格、切換汽車／機車停車場
// 機車不提供「最便宜」：機車多半是計次收費，和計時的價格不能直接比較
// 汽車停車場還有「估算停車費」（預設停 2 小時），估算中可以改成停幾小時；estimate 是 false 時不放這些按鈕
const optionItems = (query, { estimate = true } = {}) => {
  const vehicle = vehicleOf(query)
  const { action, name } = VEHICLES[vehicle]
  const sorts = [
    [null, '照距離', `依距離查詢附近${name}`],
    ...(vehicle === 'car' ? [['cheap', '最便宜', `依價格查詢附近${name}`]] : []),
    ['available', '只看有空位', `只看有空位的${name}`],
  ]
  const items = sorts
    .filter(([sort]) => sort !== (query.sort ?? null))
    .map(([sort, label, text]) =>
      quickReplyItem(refreshAction(action, { ...query, sort }, text, label)),
    )
  if (vehicle === 'car' && estimate) {
    const hours = query.hours
      ? PARKING_HOURS.filter((value) => value !== query.hours)
      : [DEFAULT_HOURS]
    for (const value of hours) {
      const label = query.hours ? `停 ${value} 小時` : '估算停車費'
      const text = `估算停 ${value} 小時的停車費`
      items.push(quickReplyItem(refreshAction(action, { ...query, hours: value }, text, label)))
    }
  }
  if (vehicle === 'car' && hasStreetData(query.city)) {
    items.push(
      quickReplyItem(
        refreshAction(
          'street',
          { ...query, radius: null, sort: null },
          '查詢附近路邊停車格',
          '路邊停車格',
        ),
      ),
    )
  }
  const other = vehicle === 'car' ? 'motor' : 'car'
  if (other === 'car' || hasMotorData(query.city)) {
    const { action: otherAction, name: otherName } = VEHICLES[other]
    items.push(
      quickReplyItem(
        refreshAction(otherAction, { ...query, sort: null }, `查詢附近${otherName}`, otherName),
      ),
    )
  }
  return items
}

// 查不到時的回覆；還能擴大範圍時多一個「擴大到 5 公里」按鈕
const emptyReply = (text, query, radius) => {
  const { action, name } = VEHICLES[vehicleOf(query)]
  const items = optionItems(query, { estimate: false }).filter(
    (item) => item.action.data.includes('sort=') === false,
  )
  if (radius < EXPAND_KM) {
    items.unshift(
      quickReplyItem(
        refreshAction(
          action,
          { ...query, radius: EXPAND_KM },
          `擴大到 ${EXPAND_KM} 公里查詢${name}`,
          `擴大到 ${EXPAND_KM} 公里`,
        ),
      ),
    )
  }
  return items.length > 0 ? { type: 'text', text, quickReply: { items } } : text
}

// query 是 { latitude, longitude, city, radius, sort, vehicle }
// city 是 TDX 縣市代碼，雙北以外才會用到；vehicle 是 motor 時查機車停車場（沒有就是汽車）
export default async (event, query = event.message) => {
  const vehicle = vehicleOf(query)
  const { action, name } = VEHICLES[vehicle]
  try {
    const { latitude, longitude } = query
    const radius = query.radius ?? NEARBY_KM
    // 機車不提供「最便宜」（按鈕資料被改過才會有）
    const sort = vehicle === 'motor' && query.sort === 'cheap' ? null : query.sort
    // 估算停車費的時數（只有汽車停車場）
    const hours = vehicle === 'car' ? (query.hours ?? null) : null
    const tdxCity =
      vehicle === 'car' && query.city && !DOUBLE_TAIPEI.includes(query.city) && hasTdxKey()
        ? query.city
        : null

    // 雙北的資料一律查（在雙北邊界附近也找得到）；雙北以外再加上該縣市的 TDX 資料（只有汽車）
    const tdxSource = (area) => ({
      name: `${cityName(area)}（TDX）`,
      area,
      load: () => loadTdxCity(area, query, radius),
    })
    const sources = [
      ...cities.map((city) => ({ name: city.name, city, load: () => loadCity(city, vehicle) })),
      ...(tdxCity ? [tdxSource(tdxCity)] : []),
    ]
    const results = await Promise.allSettled(sources.map((source) => source.load()))
    // 雙北的開放資料抓不到、查詢位置又在那個城市時，改查 TDX 的停車場（新北市的 TDX 資料沒有即時車位）
    const backups = cities
      .filter((city, i) => results[i].status === 'rejected' && city.tdx === query.city)
      .filter(() => vehicle === 'car' && hasTdxKey() && !tdxCity)
      .map((city) => tdxSource(city.tdx))
    if (backups.length > 0) {
      sources.push(...backups)
      results.push(...(await Promise.allSettled(backups.map((source) => source.load()))))
    }
    results.forEach((result, i) => {
      if (result.status === 'rejected') {
        console.error(`${sources[i].name}停車場資料抓取失敗`, result.reason?.message)
      }
    })
    const loaded = results.filter((result) => result.status === 'fulfilled')
    const failed = sources.filter((source, i) => results[i].status === 'rejected')
    const tdxFailed = failed.find((source) => source.area)
    const tdxError = tdxFailed && results[sources.indexOf(tdxFailed)].reason
    // 抓不到、也沒有改用 TDX 補上的資料
    const isPartial = failed.some((source) => {
      return (
        !source.city ||
        !sources.some((other, i) => {
          return other.area === source.city.tdx && results[i].status === 'fulfilled'
        })
      )
    })

    // 雙北以外查機車停車場時，往下說明只有雙北的資料
    if (loaded.length === 0 && (vehicle === 'car' || hasMotorData(query.city))) {
      await event.reply(retryReply(`${name}資料暫時無法取得，請稍後再試`, action, query))
      return
    }

    // 營業時間用同一個時間判斷，排序和卡片才會一致
    const now = new Date()
    const candidates = loaded
      .flatMap((result) => result.value)
      .map((place) => ({
        ...place,
        distance: distance(place.lat, place.lng, latitude, longitude, 'K'),
      }))
      .filter((place) => place.distance <= radius)
      .map((place) => ({ ...place, open: openState(place.hours, now) }))
    const nearest = pickPlaces(candidates, sort, hours).slice(0, SHOW_PLACES)

    // 雙北以外查機車停車場：說明只有雙北的資料（不管雙北的資料有沒有抓到）
    if (nearest.length === 0 && vehicle === 'motor' && !hasMotorData(query.city)) {
      await event.reply(
        emptyReply(
          `附近 ${radius} 公里內查無機車停車場（機車停車場目前只有臺北市、新北市的資料）`,
          query,
          radius,
        ),
      )
      return
    }
    // 有資料抓不到時，查不到可能只是少了那部分資料，不要說附近沒有停車場
    if (nearest.length === 0 && tdxError) {
      await event.reply(tdxUnavailableText(`${cityName(tdxFailed.area)}的停車場資料`, tdxError))
      return
    }
    if (nearest.length === 0 && isPartial) {
      await event.reply(retryReply('部分停車場資料暫時無法取得，請稍後再試', action, query))
      return
    }
    if (nearest.length === 0 && sort === 'available' && candidates.length > 0) {
      await event.reply(
        emptyReply(
          `附近 ${radius} 公里內沒有確定有空位、不在休息時間的${name}（有些停車場沒有提供即時車位）`,
          query,
          radius,
        ),
      )
      return
    }
    if (nearest.length === 0) {
      let text = `附近 ${radius} 公里內查無${name}`
      if (vehicle === 'car' && !hasTdxKey()) text += '（目前只提供臺北市與新北市的停車場資料）'
      await event.reply(emptyReply(text, query, radius))
      return
    }

    const cards = {
      type: 'flex',
      altText: altText(`附近${name}：${summary(nearest)}`),
      contents: {
        type: 'carousel',
        contents: nearest.map((place) => templateParking(place, query, action)),
      },
      quickReply: { items: optionItems(query) },
    }
    // 換了排序方式或範圍時，先說明這次是怎麼列的
    const notes = [
      radius !== NEARBY_KM ? `查詢範圍：附近 ${radius} 公里內` : '',
      sort === 'cheap' && hours
        ? `依停 ${hours} 小時的估計停車費由低到高排列（是範圍的取中間值，抓不到價格的排在後面）`
        : (SORT_NOTES[sort] ?? ''),
      hours ? ESTIMATE_NOTE : '',
    ].filter(Boolean)
    await event.reply(notes.length > 0 ? [notes.join('\n'), cards] : cards)
  } catch (error) {
    console.error('停車場查詢失敗', error)
    await event
      .reply(retryReply(`${name}資料暫時無法取得，請稍後再試`, action, query))
      .catch((replyError) => console.error(replyError.message))
  }
}
