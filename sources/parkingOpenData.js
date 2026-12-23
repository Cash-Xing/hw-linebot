// 雙北（臺北市、新北市）的停車場開放資料：停車場基本資料、剩餘車位，以及空位變化
// 基本資料一天更新一次（在背景更新）；剩餘車位快取 1 分鐘，抓不到時沿用 10 分鐘內的舊資料
import proj4 from 'proj4'
import { cached } from '../utils/cached.js'
import { recordFreshness } from '../utils/sourceStatus.js'
import { parseEntrances, parseParks, parseUpdateTime } from '../utils/parkXml.js'
import { getData, REALTIME_TIMEOUT_MS, STATIC_TIMEOUT_MS } from '../utils/http.js'
import { spacesTrend } from '../utils/spacesTrend.js'
import { fetchNtpc } from './ntpc.js'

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

// 停車場基本資料很少變動，快取一天；剩餘車位每幾分鐘更新（臺北市約 5 分鐘、新北市約 3 分鐘），快取 1 分鐘
const PLACES_CACHE_MS = 24 * 60 * 60 * 1000
const SPACES_CACHE_MS = 60 * 1000
// 剩餘車位抓不到時，沿用 10 分鐘內的上一份（卡片上會顯示資料時間）
const SPACES_STALE_MS = 10 * 60 * 1000
// 抓取失敗後，這段時間內不再重抓，資料來源連不上時查詢不用每次都等逾時
const RETRY_MS = 60 * 1000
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
// 每座停車場整理成 { car, motor }（沒有即時車位的是 null）；at 是抓取時間，
// dataAt 是資料本身寫的更新時間（只有臺北市有，新北市是 null）
const toCount = (text) => (/^\d+$/.test(String(text ?? '').trim()) ? Number(text) : null)
const toSpace = (value) => {
  const car = toCount(value.AVAILABLECAR)
  const motor = toCount(value.AVAILABLEMOTOR)
  return car === null && motor === null ? null : [value.ID, { car, motor }]
}
const toSpaces = (pairs, dataAt = null) => ({ at: Date.now(), dataAt, byId: new Map(pairs) })

// tdx 是 TDX 的縣市代碼：開放資料抓不到時，改查 TDX 的停車場資料
// 停車場基本資料一天更新一次；已經有資料時在背景更新，抓不到就繼續用舊的
const PLACES_OPTIONS = { background: true, retryMs: RETRY_MS }
export const cities = [
  {
    name: '新北市',
    tdx: 'NewTaipei',
    loadPlaces: cached(
      async () => {
        return fetchNtpc(NTPC_PLACES_URL, {
          map: (value) => (hasSpaces(value) ? toPlace(value, value.ADDRESS) : null),
          timeout: STATIC_TIMEOUT_MS,
        })
      },
      PLACES_CACHE_MS,
      { ...PLACES_OPTIONS, label: '新北市停車場資料' },
    ),
    fetchSpaces: async () => {
      return toSpaces(
        await fetchNtpc(NTPC_SPACES_URL, { map: toSpace, timeout: REALTIME_TIMEOUT_MS }),
      )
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
      const xml = await getData(TPE_SPACES_URL, {
        responseType: 'text',
        timeout: REALTIME_TIMEOUT_MS,
      })
      const rows = parseParks(xml, ['ID', 'AVAILABLECAR', 'AVAILABLEMOTOR'])
      return toSpaces(rows.map(toSpace).filter(Boolean), parseUpdateTime(xml))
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

// ---- 資料有沒有在更新：沒有確定在更新的車位數不顯示，才不會把舊數字當成即時的 ----
// 新北市的即時車位資料曾經停在同一份（網頁寫每 3 分鐘更新），數字一直不變，卡片上卻像是即時的
// - 臺北市的資料寫了更新時間，直接看它多舊，伺服器一啟動就判斷得出來
// - 新北市的資料沒有時間，只能看內容有沒有變：伺服器啟動後，看到內容變動過才算有在更新
// 不管哪個城市，整個城市超過這麼久沒有更新就當作停止更新；恢復更新後馬上照常顯示
// （幾百座停車場平常幾分鐘內就會有變動，半夜車少也很少整整 30 分鐘都沒變）
export const FROZEN_MS = 30 * 60 * 1000

// 兩份剩餘車位是不是完全一樣
const sameSpaces = (a, b) => {
  if (a.byId.size !== b.byId.size) return false
  for (const [id, value] of a.byId) {
    const other = b.byId.get(id)
    if (!other || other.car !== value.car || other.motor !== value.motor) return false
  }
  return true
}

// 資料最近一次更新的時間：資料本身寫的時間，沒有的話用內容最近一次變動的時間
const updatedAt = (spaces) => spaces.dataAt ?? spaces.changedAt ?? spaces.at

// 'fresh' 有在更新；'frozen' 停止更新；'checking' 還不知道（剛啟動，還沒看到內容變動）
// changedAt 是內容最近一次變動的時間（第一次抓到時是抓取時間）；changed 是啟動後內容有沒有變動過
export const freshnessOf = ({ at, dataAt, changedAt, changed }) => {
  if (at - Math.min(dataAt ?? at, changedAt) >= FROZEN_MS) return 'frozen'
  return dataAt || changed ? 'fresh' : 'checking'
}

for (const city of cities) {
  city.history = []
  // 上一次抓到的剩餘車位，用來判斷內容有沒有變
  let latest = null
  const label = `${city.name}剩餘車位`
  city.loadSpaces = cached(
    async () => {
      const spaces = await city.fetchSpaces()
      const same = latest !== null && sameSpaces(latest, spaces)
      spaces.changedAt = same ? latest.changedAt : spaces.at
      spaces.changed = same ? latest.changed : latest !== null
      spaces.freshness = freshnessOf(spaces)
      latest = spaces
      // GET /health 顯示「沒有更新」或「確認中」
      recordFreshness(label, spaces.freshness, Math.min(updatedAt(spaces), spaces.changedAt))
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
    { staleMs: SPACES_STALE_MS, retryMs: RETRY_MS, label },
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
export const loadCity = async (city, vehicle) => {
  const [places, spaces] = await Promise.all([
    city.loadPlaces(),
    city.loadSpaces().catch((error) => {
      console.error(`${city.name}即時車位資料抓取失敗`, error.message)
      return { at: null, byId: new Map() }
    }),
  ])
  // 不確定有沒有在更新的資料不顯示車位數；hiddenSpaces 讓卡片與回覆前面說明是哪個城市、什麼原因
  // （本來就沒有即時車位的停車場，例如新北市的機車位，照樣顯示「沒有提供即時車位」）
  const isLive = spaces.freshness === 'fresh'
  const past = isLive ? pastSpaces(city, spaces.at) : null
  const minutes = past ? Math.round((spaces.at - past.at) / 60000) : 0
  const totalOf = (place) => (vehicle === 'motor' ? place.totalMotor : place.totalCar)
  return places
    .filter((place) => totalOf(place) > 0)
    .map((place) => {
      const live = spaces.byId.get(place.id)?.[vehicle] ?? null
      const available = isLive ? live : null
      return {
        ...place,
        available,
        total: totalOf(place),
        spacesAt: updatedAt(spaces),
        hiddenSpaces:
          live !== null && !isLive ? { city: city.name, reason: spaces.freshness } : null,
        trend: past
          ? spacesTrend(available, past.byId.get(place.id)?.[vehicle], totalOf(place), minutes)
          : null,
      }
    })
}
