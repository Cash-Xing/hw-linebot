import { gunzipSync } from 'node:zlib'
import { distance } from '../utils/distance.js'
import { cached } from '../utils/cached.js'
import {
  getData,
  isConnectionError,
  REALTIME_TIMEOUT_MS,
  STATIC_TIMEOUT_MS,
} from '../utils/http.js'
import { altText } from '../utils/format.js'
import { etaText, todayTimes } from '../utils/busPosition.js'
import { quickReplyItem, refreshAction, retryReply } from '../utils/refresh.js'
import { pickStops } from '../utils/stopOrder.js'
import { isSafeRouteName, normalizeRoute } from '../utils/routeQuery.js'
import templateBus from '../templates/bus.js'
import {
  anyOfFilter,
  boundsFilter,
  busPath,
  cellBounds,
  cityName,
  createCache,
  DOUBLE_TAIPEI,
  hasTdxKey,
  tdxGet,
  tdxUnavailableText,
} from '../utils/tdx.js'

// 新北市：公車站位資訊（每一筆是「某路線在某一站」，同一個站牌會有很多筆）、
// 公車路線清單（路線編號對應路線名稱與起訖站）、預估到站時間（剩餘秒數，負數是狀態代碼）
const NTPC_STOPS_URL =
  'https://data.ntpc.gov.tw/api/datasets/34b402a8-53d9-483d-9406-24a682c2d6dc/json'
const NTPC_ROUTES_URL =
  'https://data.ntpc.gov.tw/api/datasets/0ee4e6bf-cee6-4ec8-8fe1-71f544015127/json'
const NTPC_ETA_URL =
  'https://data.ntpc.gov.tw/api/datasets/07f7ccb3-ed00-43c4-966d-08e9dab24e95/json'
// 臺北市：同樣三種資料，格式是 gzip 壓縮的 JSON
const TPE_STOPS_URL = 'https://tcgbusfs.blob.core.windows.net/blobbus/GetStop.gz'
const TPE_ROUTES_URL = 'https://tcgbusfs.blob.core.windows.net/blobbus/GetRoute.gz'
const TPE_ETA_URL = 'https://tcgbusfs.blob.core.windows.net/blobbus/GetEstimateTime.gz'

const PAGE_SIZE = 1000
const PARALLEL_PAGES = 8
// 站牌和路線資料很少變動，快取一天；到站時間變動快，只快取 30 秒
const STOP_CACHE_MS = 24 * 60 * 60 * 1000
const ETA_CACHE_MS = 30 * 1000
// 新北市的到站資料每次更新都會先清空，再花約 30 秒逐步補回，這段期間抓到的資料不完整
// 筆數達到站位數的 95% 才算完整；不完整時每 3 秒重抓，最多等 40 秒（LINE 的回覆期限約 1 分鐘）
const ETA_COMPLETE_RATIO = 0.95
const ETA_RETRY_MS = 3 * 1000
const ETA_WAIT_MS = 40 * 1000
// 資料更新中時，可以沿用 2 分鐘內的上一份完整資料
const ETA_REUSE_MS = 2 * 60 * 1000
// 抓取失敗後，這段時間內不再重抓（直接沿用舊資料或改用備援），資料來源連不上時查詢不用每次都等逾時
const STOPS_RETRY_MS = 60 * 1000
const ETA_RETRY_MS_AFTER_FAIL = 30 * 1000
// 只顯示這個距離內的站牌；查不到時可以擴大到 EXPAND_KM
const NEARBY_KM = 1
const EXPAND_KM = 3
const SHOW_STOPS = 5
// 先看最近的這幾個站牌的到站時間，有班車在路上的排前面，再取前 SHOW_STOPS 個
// （雙北的到站資料本來就是整個城市一起抓；TDX 一次最多查 60 個站位，10 個站牌仍然是 1 次呼叫）
const POOL_STOPS = 10
const SHOW_BUSES = 5
// 「看全部路線」最多列出這麼多筆（一張卡片的資料上限是 30 KB，30 筆約 20 KB）
const MAX_ALL_BUSES = 30

// 新北市：一次平行抓好幾頁；只要有一頁不滿 1000 筆，就代表已經到最後一頁
// 每抓到一頁就用 map 整理成需要的格式，不保留原始資料，省記憶體
const fetchNtpc = async (url, map, timeout) => {
  const rows = []
  for (let start = 0; ; start += PARALLEL_PAGES) {
    const sizes = await Promise.all(
      Array.from({ length: PARALLEL_PAGES }, async (_, i) => {
        const data = await getData(url, { params: { page: start + i, size: PAGE_SIZE }, timeout })
        for (const value of data) rows.push(map(value))
        return data.length
      }),
    )
    if (sizes.some((size) => size < PAGE_SIZE)) return rows
  }
}

// 臺北市：下載 .gz 後解壓縮，資料在 BusInfo 裡；開頭可能有 BOM
const fetchTaipei = async (url, timeout) => {
  const data = await getData(url, { responseType: 'arraybuffer', timeout })
  const text = gunzipSync(Buffer.from(data))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
  return JSON.parse(text).BusInfo ?? []
}

// 兩個城市的欄位名稱只差大小寫，統一整理成同樣的格式
// 站位：{ id, locationId, name, address, lat, lng, routeId, goBack, seq }（後三個給路線詳細用）
// 路線：{ id, name, departure, destination, times }；times 是首末班時間，給路線詳細用
// times：{ weekday: { go: [首班, 末班], back: [首班, 末班] }, holiday: 同樣格式 }，時間是「0525」這種格式
// 到站：{ stopId, routeId, goBack, estimate }
// tdx 是 TDX 的縣市代碼、prefix 是 TDX 編號的開頭：雙北的站位、路線編號和 TDX 相同，只是 TDX 多了開頭
// （例如新北市的站位 18106 是 TDX 的 NWT18106），開放資料抓不到時改用 TDX 的資料
const cities = [
  {
    name: '新北市',
    // 路線詳細按鈕裡用來分辨城市
    key: 'ntpc',
    tdx: 'NewTaipei',
    prefix: 'NWT',
    fetchStops: async () => {
      const [stops, routes] = await Promise.all([
        fetchNtpc(
          NTPC_STOPS_URL,
          (stop) => ({
            id: String(stop.id),
            locationId: String(stop.stoplocationid),
            name: stop.namezh,
            address: stop.address,
            lat: Number(stop.latitude),
            lng: Number(stop.longitude),
            routeId: String(stop.routeid),
            goBack: String(stop.goback),
            seq: Number(stop.seqno),
          }),
          STATIC_TIMEOUT_MS,
        ),
        fetchNtpc(
          NTPC_ROUTES_URL,
          (route) => ({
            id: String(route.id),
            name: route.namezh,
            departure: route.departurezh,
            destination: route.destinationzh,
            times: {
              weekday: {
                go: [route.gofirstbustime, route.golastbustime],
                back: [route.backfirstbustime, route.backlastbustime],
              },
              holiday: {
                go: [route.holidaygofirstbustime, route.holidaygolastbustime],
                back: [route.holidaybackfirstbustime, route.holidaybacklastbustime],
              },
            },
          }),
          STATIC_TIMEOUT_MS,
        ),
      ])
      return { stops, routes }
    },
    fetchEta: () => {
      return fetchNtpc(
        NTPC_ETA_URL,
        (record) => ({
          stopId: String(record.stopid),
          routeId: String(record.routeid),
          goBack: String(record.goback),
          estimate: String(record.estimatetime),
        }),
        REALTIME_TIMEOUT_MS,
      )
    },
  },
  {
    name: '臺北市',
    key: 'tpe',
    tdx: 'Taipei',
    prefix: 'TPE',
    fetchStops: async () => {
      const [stops, routes] = await Promise.all([
        fetchTaipei(TPE_STOPS_URL, STATIC_TIMEOUT_MS),
        fetchTaipei(TPE_ROUTES_URL, STATIC_TIMEOUT_MS),
      ])
      return {
        stops: stops.map((stop) => ({
          id: String(stop.Id),
          locationId: String(stop.stopLocationId),
          name: stop.nameZh,
          address: stop.address,
          lat: Number(stop.latitude),
          lng: Number(stop.longitude),
          routeId: String(stop.routeId),
          goBack: String(stop.goBack),
          seq: Number(stop.seqNo),
        })),
        routes: routes.map((route) => ({
          id: String(route.Id),
          name: route.nameZh,
          departure: route.departureZh,
          destination: route.destinationZh,
          times: {
            weekday: {
              go: [route.goFirstBusTime, route.goLastBusTime],
              back: [route.backFirstBusTime, route.backLastBusTime],
            },
            holiday: {
              go: [route.holidayGoFirstBusTime, route.holidayGoLastBusTime],
              back: [route.holidayBackFirstBusTime, route.holidayBackLastBusTime],
            },
          },
        })),
      }
    },
    fetchEta: async () => {
      const records = await fetchTaipei(TPE_ETA_URL, REALTIME_TIMEOUT_MS)
      return records.map((record) => ({
        stopId: String(record.StopID),
        routeId: String(record.RouteID),
        goBack: String(record.GoBack),
        estimate: String(record.EstimateTime),
      }))
    },
  },
]

// 到站時間的狀態代碼（雙北相同），排序依照對使用者的參考價值
const STATUSES = {
  '-1': { text: '尚未發車', order: 1 },
  '-3': { text: '末班已過', order: 2 },
  '-4': { text: '今日停駛', order: 3 },
  '-2': { text: '不停靠', order: 4 },
}

// 整理成 Map：站位 ID → 路線 [{ routeId, goBack, seconds }]，或沒有班次的 [{ routeId, goBack, status }]
const groupEta = (records) => {
  const byStop = new Map()
  for (const record of records) {
    // 純數字是剩餘秒數；負數是狀態代碼；其他格式略過
    const isSeconds = /^\d+$/.test(record.estimate)
    const status = STATUSES[record.estimate]
    if (!isSeconds && !status) continue
    if (!byStop.has(record.stopId)) byStop.set(record.stopId, [])
    byStop.get(record.stopId).push({
      routeId: record.routeId,
      goBack: record.goBack,
      ...(isSeconds ? { seconds: Number(record.estimate) } : { status }),
    })
  }
  return byStop
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

for (const city of cities) {
  // 一天更新一次；已經有資料時在背景更新，抓不到就繼續用舊的
  city.loadStops = cached(
    async () => {
      const { stops, routes } = await city.fetchStops()
      return {
        stops,
        routes: new Map(routes.map((route) => [route.id, route])),
      }
    },
    STOP_CACHE_MS,
    { background: true, retryMs: STOPS_RETRY_MS, label: `${city.name}公車站牌資料` },
  )

  // 最近一份完整的到站資料 { at: 抓取時間, byStop }
  let lastEta = null

  // 回傳完整的到站資料；等太久仍不完整時拋出錯誤（不會被快取，下次查詢會重新抓）
  city.loadEta = cached(
    async () => {
      // 站牌資料（用來判斷到站資料完不完整）和第一次的到站資料同時抓，伺服器剛啟動時不用多等
      const stopsReady = city.loadStops()
      // 到站資料先失敗時不會等站牌資料，站牌資料之後失敗也不能變成沒有處理的錯誤
      stopsReady.catch(() => {})
      const deadline = Date.now() + ETA_WAIT_MS
      let previousCount = 0

      for (;;) {
        const at = Date.now()
        let records
        try {
          records = await city.fetchEta()
        } catch (error) {
          // 連不上（例如伺服器故障）時重試也沒用，直接失敗（查詢時會改向 TDX 查）
          if (isConnectionError(error)) {
            if (lastEta && Date.now() - lastEta.at < ETA_REUSE_MS) return lastEta
            throw new Error(`${city.name}公車到站資料抓取失敗：${error.message}`, { cause: error })
          }
          // 其他錯誤（更新期間偶爾發生）當成不完整再試一次
          records = []
        }
        const stopCount = (await stopsReady).stops.length
        const count = records.length
        // 筆數偏少但連續兩次相同，代表資料沒有在增加，本來就只有這些
        const isComplete =
          count >= stopCount * ETA_COMPLETE_RATIO || (count > 0 && count === previousCount)

        if (isComplete) {
          lastEta = { at, byStop: groupEta(records) }
          return lastEta
        }
        if (lastEta && Date.now() - lastEta.at < ETA_REUSE_MS) return lastEta
        if (Date.now() + ETA_RETRY_MS > deadline) throw new Error(`${city.name}公車到站資料更新中`)

        previousCount = count
        await sleep(ETA_RETRY_MS)
      }
    },
    ETA_CACHE_MS,
    { retryMs: ETA_RETRY_MS_AFTER_FAIL },
  )

  // 先載入站牌資料，讓第一次查詢不用等太久
  city.loadStops().catch((error) => {
    console.error(`${city.name}公車站牌資料預先載入失敗`, error.message)
  })
}

// 使用者按下查詢、還在選位置時先抓到站資料，傳來位置時就不用等；失敗時查詢會再抓一次
export const prefetchBus = () => {
  return Promise.allSettled(cities.map((city) => city.loadEta()))
}

// 同一個實體站牌（stopLocationId，雙北共用同一套編號）可能有兩個城市的路線，合併成一個站牌
const mergePlaces = (networks) => {
  const byLocation = new Map()
  for (const { city, network } of networks) {
    for (const stop of network.stops) {
      if (!byLocation.has(stop.locationId)) {
        byLocation.set(stop.locationId, {
          locationId: stop.locationId,
          name: stop.name,
          // 地址後面有方向，例如「鄭州路8號(向東)」，用來分辨同名的站牌；拿掉開頭的縣市
          address: (stop.address ?? '').replace(/^(新北市|臺北市|台北市)/, ''),
          lat: stop.lat,
          lng: stop.lng,
          stops: [],
        })
      }
      // 方向用站位資料的：新北市到站資料的 goback 在夜間常是 2、3 這類狀態值，不是方向
      byLocation
        .get(stop.locationId)
        .stops.push({ city, id: stop.id, goBack: stop.goBack, routeId: stop.routeId })
    }
  }
  return [...byLocation.values()]
}

const routeLabel = (bus, routes) => {
  const route = routes.get(bus.routeId)
  // TDX 的到站資料本身就有路線名稱，路線資料查不到時用它
  // goBack 0 是去程，往終點站；1 是返程，往起點站
  const destination = bus.goBack === '0' ? route?.destination : route?.departure
  return {
    route: route?.name ?? bus.routeName ?? bus.routeId,
    destination: destination ? `往 ${destination}` : '',
  }
}

// 通知與聊天列表的預覽文字，例如「捷運公館站：208 往 新店 3 分、254 往 大鵬新城 6 分」
const summary = (stops) => {
  return stops
    .map((stop) => {
      const buses = stop.buses
        .filter((bus) => !bus.status)
        .slice(0, 2)
        .map((bus) => `${bus.route} ${bus.eta}`)
      return `${stop.name}：${buses.length > 0 ? buses.join('、') : '目前沒有班車在路上'}`
    })
    .join('；')
}

// ---- 交通部 TDX：雙北以外的市區公車，以及全台的公路客運（InterCity） ----
// 每次查詢約 2 次呼叫：附近站牌、這些站牌的到站時間；路線清單每個縣市每天 1 次
// 公路客運算是額外的功能：額度或名額不夠時先略過，不影響市區公車
const tdxPlacesCache = createCache(STOP_CACHE_MS)
const tdxRoutesCache = createCache(STOP_CACHE_MS, 50)
const tdxEtaCache = createCache(ETA_CACHE_MS, 5000)
const tdxRouteEtaCache = createCache(ETA_CACHE_MS, 200)
// 一次最多查這麼多個站位的到站時間，控制條件長度
const TDX_ETA_LIMIT = 60
// TDX 的 StopStatus：0 正常、1 尚未發車、2 交管不停靠、3 末班車已過、4 今日未營運
const TDX_STATUSES = { 1: STATUSES['-1'], 2: STATUSES['-2'], 3: STATUSES['-3'], 4: STATUSES['-4'] }
// 同名又在這個距離內的站牌合併成一張卡片（例如轉運站的各個月台、同一站的公路客運站位）
const SAME_STOP_KM = 0.08

const tdxOptions = (area) => {
  return area === 'InterCity' ? { priority: 'extra', wait: false } : { priority: 'core' }
}

// 附近的站牌；同一個站（StationID）的各個站位合併成一個站牌
const loadTdxPlaces = async (area, location, radius) => {
  const bounds = cellBounds(location, radius)
  const key = `${area}:${radius}:${bounds.key}`
  const saved = tdxPlacesCache.get(key)
  if (saved) return saved

  const stops = await tdxGet(
    busPath('Stop', area),
    {
      $filter: boundsFilter('StopPosition', bounds),
      $select: 'StopUID,StopName,StopPosition,StopAddress,StationID',
    },
    tdxOptions(area),
  )
  const places = groupStations(area, stops)
  tdxPlacesCache.set(key, places)
  return places
}

// TDX 的站位整理成站牌：同一個站（StationID）的各個站位合併成一個站牌
const groupStations = (area, stops) => {
  const byStation = new Map()
  for (const stop of stops) {
    if (!stop.StopPosition?.PositionLat || !stop.StopName?.Zh_tw) continue
    const stationKey = stop.StationID || stop.StopUID
    if (!byStation.has(stationKey)) {
      byStation.set(stationKey, {
        // 雙北的 StationID 就是開放資料的實體站牌編號，改用 TDX 補上雙北資料時用來合併站牌
        ...(DOUBLE_TAIPEI.includes(area) && stop.StationID ? { locationId: stop.StationID } : {}),
        name: stop.StopName.Zh_tw,
        // 地址用來分辨同名的站牌；拿掉開頭的縣市
        address: (stop.StopAddress ?? '').replace(/^.{2}[市縣]/, ''),
        lat: stop.StopPosition.PositionLat,
        lng: stop.StopPosition.PositionLon,
        stops: [],
        source: 'tdx',
      })
    }
    byStation.get(stationKey).stops.push({ area, id: stop.StopUID })
  }
  // 有些縣市同一個站（例如轉運站的各個月台）會拆成好幾個站，名稱相同又很近就合併
  const places = []
  for (const station of byStation.values()) {
    const same = places.find((place) => isSameStop(place, station))
    if (same) same.stops.push(...station.stops)
    else places.push(station)
  }
  return places
}

// 某條路線（用名稱）經過的站位，指定路線查詢用：比下載附近所有站牌省很多 TDX 額度
// 1 次呼叫，每天更新；回傳和 Stop 資料相同格式的站位（沒有地址）
const tdxRouteStopsCache = createCache(STOP_CACHE_MS, 200)
const loadTdxRouteStops = async (area, name, options) => {
  const key = `${area}|${name}`
  const saved = tdxRouteStopsCache.get(key)
  if (saved) return saved
  if (!isSafeRouteName(name)) return []
  const routes = await tdxGet(
    busPath('StopOfRoute', area),
    { $filter: `RouteName/Zh_tw eq '${name}'`, $select: 'RouteUID,Stops' },
    options,
  )
  const byId = new Map()
  for (const stop of routes.flatMap((route) => route.Stops ?? [])) byId.set(stop.StopUID, stop)
  const stops = [...byId.values()]
  tdxRouteStopsCache.set(key, stops)
  return stops
}

const isSameStop = (a, b) => {
  return a.name === b.name && distance(a.lat, a.lng, b.lat, b.lng, 'K') <= SAME_STOP_KM
}

// 公路客運（以及改用 TDX 補上的雙北資料）的站牌如果和市區公車的站牌同名又很近，併進同一張卡片；其他的自成一張
const attachIntercity = (places, intercity) => {
  const result = places.map((place) => ({ ...place, stops: [...place.stops] }))
  for (const station of intercity) {
    const same =
      (station.locationId && result.find((place) => place.locationId === station.locationId)) ||
      result.find((place) => isSameStop(place, station))
    if (same) {
      same.stops.push(...station.stops)
      same.source = 'tdx'
    } else {
      result.push(station)
    }
  }
  return result
}

// 路線名稱與起訖站，給「往 ○○」用
const loadTdxRoutes = async (area) => {
  const saved = tdxRoutesCache.get(area)
  if (saved) return saved
  const routes = await tdxGet(
    busPath('Route', area),
    { $select: 'RouteUID,RouteName,DepartureStopNameZh,DestinationStopNameZh' },
    tdxOptions(area),
  )
  const byId = new Map(
    routes.map((route) => [
      route.RouteUID,
      {
        name: route.RouteName?.Zh_tw,
        departure: route.DepartureStopNameZh,
        destination: route.DestinationStopNameZh,
      },
    ]),
  )
  tdxRoutesCache.set(area, byId)
  return byId
}

const toTdxBus = (record) => {
  const status = TDX_STATUSES[record.StopStatus]
  const isRunning = record.StopStatus === 0 && Number.isFinite(record.EstimateTime)
  if (!isRunning && !status) return null
  return {
    routeId: record.RouteUID,
    routeName: record.RouteName?.Zh_tw,
    subRouteId: record.SubRouteUID,
    // Direction 0 是去程（往終點站）、1 是返程（往起點站），和雙北的 goBack 相同
    goBack: String(record.Direction === 1 ? 1 : 0),
    ...(isRunning ? { seconds: record.EstimateTime } : { status }),
  }
}

// 補齊這些站位的到站時間，存在快取：站位 ID → { at, buses }
const loadTdxEta = async (area, stopIds) => {
  const missing = stopIds.filter((id) => tdxEtaCache.get(id) === undefined).slice(0, TDX_ETA_LIMIT)
  if (missing.length === 0) return
  const records = await tdxGet(
    busPath('EstimatedTimeOfArrival', area),
    {
      $filter: anyOfFilter('StopUID', missing),
      $select: 'StopUID,RouteUID,RouteName,SubRouteUID,Direction,EstimateTime,StopStatus',
    },
    tdxOptions(area),
  )
  const at = Date.now()
  const byStop = new Map(missing.map((id) => [id, []]))
  for (const record of records) {
    const bus = toTdxBus(record)
    if (bus) byStop.get(record.StopUID)?.push(bus)
  }
  for (const [id, buses] of byStop) tdxEtaCache.set(id, { at, buses })
}

// 某條路線（用名稱，例如「300」）在這個縣市各站位的到站時間：指定路線查詢用，1 次呼叫
// 回傳 { at, stopIds: 經過的站位, byStop: 站位 ID → [bus] }
// 同一份資料也存進路線詳細的快取，接著看路線詳細時不用再查
const loadTdxRouteByName = async (area, name, options) => {
  const key = `${area}|name|${name}`
  const saved = tdxRouteEtaCache.get(key)
  if (saved) return saved
  // 名稱已經檢查過格式（沒有引號），還是再確認一次，避免被插入其他查詢條件
  if (!isSafeRouteName(name)) return { at: Date.now(), stopIds: new Set(), byStop: new Map() }
  const records = await tdxGet(
    busPath('EstimatedTimeOfArrival', area),
    {
      $filter: `RouteName/Zh_tw eq '${name}'`,
      $select:
        'StopUID,StopName,StopSequence,RouteUID,RouteName,SubRouteUID,Direction,EstimateTime,StopStatus',
    },
    options,
  )
  const at = Date.now()
  const byStop = new Map()
  const byRoute = new Map()
  for (const record of records) {
    const bus = toTdxBus(record)
    if (bus) {
      if (!byStop.has(record.StopUID)) byStop.set(record.StopUID, [])
      byStop.get(record.StopUID).push(bus)
    }
    const routeKey = `${area}|${record.RouteUID}|${record.Direction === 1 ? 1 : 0}`
    if (!byRoute.has(routeKey)) byRoute.set(routeKey, [])
    byRoute.get(routeKey).push(record)
  }
  for (const [routeKey, list] of byRoute) tdxRouteEtaCache.set(routeKey, { at, records: list })
  const result = { at, stopIds: new Set(records.map((record) => record.StopUID)), byStop }
  tdxRouteEtaCache.set(key, result)
  return result
}

// ---- 雙北開放資料的備援：開放資料抓不到時改用 TDX ----
// 雙北的站位、路線編號和 TDX 相同（TDX 多了開頭的 NWT／TPE），整理成和開放資料相同的格式
// 平常不會用到 TDX 額度，只有開放資料抓不到時才查
const BACKUP_ETA_CALLS = 3
const stripPrefix = (city, id) => (id?.startsWith(city.prefix) ? id.slice(city.prefix.length) : id)
const fromTdxBus = (city, bus) => ({
  routeId: stripPrefix(city, bus.routeId),
  goBack: bus.goBack,
  ...(bus.status ? { status: bus.status } : { seconds: bus.seconds }),
})

// 附近這些站位的到站時間（1～3 次呼叫，每次最多 60 個站位）
// 回傳和 city.loadEta 相同格式的 { at, byStop }，另外標記 source: 'tdx'（卡片上要標示資料來源）
const loadTdxBackupEta = async (city, stopIds) => {
  const ids = [...new Set(stopIds)].map((id) => city.prefix + id)
  for (let i = 0; i < BACKUP_ETA_CALLS; i++) await loadTdxEta(city.tdx, ids)
  let at = Infinity
  const byStop = new Map()
  for (const id of ids) {
    const saved = tdxEtaCache.get(id)
    if (!saved) continue
    at = Math.min(at, saved.at)
    byStop.set(
      stripPrefix(city, id),
      saved.buses.map((bus) => fromTdxBus(city, bus)),
    )
  }
  if (byStop.size === 0) throw new Error('TDX 沒有這些站位的到站資料')
  return { at, byStop, source: 'tdx' }
}

// 某條路線各站位的到站時間，路線詳細用（1 次呼叫）
const loadTdxBackupRouteEta = async (city, route) => {
  const key = `${city.tdx}|backup|${route}`
  const saved = tdxRouteEtaCache.get(key)
  if (saved) return saved
  // 路線編號會放進查詢條件，只接受英數字
  if (!/^[\w-]{1,40}$/.test(route)) throw new Error('路線編號格式不對')
  const records = await tdxGet(
    busPath('EstimatedTimeOfArrival', city.tdx),
    {
      $filter: `RouteUID eq '${city.prefix}${route}'`,
      $select: 'StopUID,RouteUID,Direction,EstimateTime,StopStatus',
    },
    { priority: 'extra' },
  )
  const byStop = new Map()
  for (const record of records) {
    const bus = toTdxBus(record)
    if (!bus) continue
    const id = stripPrefix(city, record.StopUID)
    if (!byStop.has(id)) byStop.set(id, [])
    byStop.get(id).push(fromTdxBus(city, bus))
  }
  const result = { at: Date.now(), byStop, source: 'tdx' }
  tdxRouteEtaCache.set(key, result)
  return result
}

// 雙北哪些城市的站牌資料抓不到、而且查詢位置就在那個城市：這些城市改查 TDX
// results 是 cities 各自 loadStops 的 Promise.allSettled 結果
const backupAreasFor = (query, results) => {
  if (!hasTdxKey()) return []
  return cities
    .filter((city, i) => results[i].status === 'rejected' && city.tdx === query.city)
    .map((city) => city.tdx)
}

// ---- 路線詳細：某條路線某個方向依序經過的站，以及各站的到站時間 ----

// 雙北：從站位資料整理出每條路線依序經過的站位；第一次用到時才整理，跟著站牌資料一起快取
const routeStops = (network, routeId, goBack) => {
  if (!network.byRoute) {
    const byRoute = new Map()
    for (const stop of network.stops) {
      const key = `${stop.routeId}|${stop.goBack}`
      if (!byRoute.has(key)) byRoute.set(key, [])
      byRoute.get(key).push(stop)
    }
    for (const list of byRoute.values()) list.sort((a, b) => a.seq - b.seq)
    network.byRoute = byRoute
  }
  return network.byRoute.get(`${routeId}|${goBack}`) ?? []
}

// params 是 { area, route, dir, stop, sub }；回傳 { route, destination, times, rows, at, source }
// rows 是依序經過的站 [{ id, name, seconds 或 status }]；查不到時回傳 null
export const loadRouteDetail = async ({ area, route, dir, stop, sub }) => {
  const city = cities.find((value) => value.key === area)
  if (city) {
    const network = await city.loadStops()
    const stops = routeStops(network, route, dir)
    if (!stops.some((value) => value.id === stop)) return null
    // 到站資料抓不到時改向 TDX 查這條路線
    const eta = await city.loadEta().catch((error) => {
      if (!hasTdxKey()) throw error
      console.error(`${error.message}，改用 TDX`)
      return loadTdxBackupRouteEta(city, route)
    })
    const info = network.routes.get(route)
    return {
      route: info?.name ?? route,
      destination: dir === '0' ? info?.destination : info?.departure,
      times: todayTimes(info?.times, dir),
      at: eta.at,
      rows: stops.map((value) => {
        // 站位 ID 已經分了路線與方向，只要比對路線（到站資料的方向欄位不可靠）
        const bus = (eta.byStop.get(value.id) ?? []).find((item) => item.routeId === route)
        return { id: value.id, name: value.name, seconds: bus?.seconds, status: bus?.status }
      }),
      ...(eta.source ? { source: eta.source } : {}),
    }
  }

  // TDX：到站資料本身就有站名與站序，1 次呼叫就夠
  const key = `${area}|${route}|${dir}`
  let saved = tdxRouteEtaCache.get(key)
  if (!saved) {
    const records = await tdxGet(
      busPath('EstimatedTimeOfArrival', area),
      {
        $filter: `RouteUID eq '${route}' and Direction eq ${dir}`,
        $select:
          'StopUID,StopName,StopSequence,RouteUID,RouteName,SubRouteUID,Direction,EstimateTime,StopStatus',
      },
      { priority: 'extra' },
    )
    saved = { at: Date.now(), records }
    tdxRouteEtaCache.set(key, saved)
  }
  // 同一條路線可能有好幾個子路線（例如區間車），只看使用者點的那一個
  const records = saved.records.some((record) => record.SubRouteUID === sub)
    ? saved.records.filter((record) => record.SubRouteUID === sub)
    : saved.records
  const seen = new Set()
  const rows = records
    .sort((a, b) => a.StopSequence - b.StopSequence)
    .filter((record) => !seen.has(record.StopUID) && seen.add(record.StopUID))
    .map((record) => {
      const bus = toTdxBus(record)
      return {
        id: record.StopUID,
        name: record.StopName?.Zh_tw ?? '',
        seconds: bus?.seconds,
        status: bus?.status,
      }
    })
  if (!rows.some((row) => row.id === stop)) return null
  const info = (await loadTdxRoutes(area).catch(() => new Map())).get(route)
  return {
    route: info?.name ?? records[0]?.RouteName?.Zh_tw ?? route,
    destination: dir === '0' ? info?.destination : info?.departure,
    at: saved.at,
    rows,
    source: 'tdx',
  }
}

// ---- 直接查路線（例如輸入「307」）：找離使用者最近、經過這條路線的站 ----
export const LINE_KM = 3

// query 是 { latitude, longitude, city, route }
// 回傳 { stops, error }：stops 是 [{ area, route, dir, stop, sub }]，最近的在前面，
// 最多 2 個（另一個方向最近的站）；error 是抓不到資料的原因（有的話）
export const findRouteStops = async (query) => {
  const name = normalizeRoute(query.route)
  const { latitude, longitude } = query
  const candidates = []
  const add = (params, lat, lng) => {
    const km = distance(lat, lng, latitude, longitude, 'K')
    if (km <= LINE_KM && ['0', '1'].includes(params.dir)) candidates.push({ params, km })
  }
  let error = null

  // 雙北：站位資料本身就有路線，不用另外查
  const results = await Promise.allSettled(cities.map((city) => city.loadStops()))
  const backupAreas = backupAreasFor(query, results)
  results.forEach((result, i) => {
    if (result.status !== 'fulfilled') {
      error = result.reason
      return
    }
    const network = result.value
    const ids = new Set(
      [...network.routes.values()]
        .filter((route) => normalizeRoute(route.name) === name)
        .map((route) => route.id),
    )
    for (const stop of network.stops) {
      if (!ids.has(stop.routeId)) continue
      add(
        { area: cities[i].key, route: stop.routeId, dir: stop.goBack, stop: stop.id },
        stop.lat,
        stop.lng,
      )
    }
  })

  // 雙北以外的市區公車（雙北的資料抓不到時也查 TDX），再來是公路客運；前面找到了就不再查，省 TDX 額度
  const tdxAreas =
    query.city && hasTdxKey()
      ? [...(DOUBLE_TAIPEI.includes(query.city) ? backupAreas : [query.city]), 'InterCity']
      : []
  for (const area of tdxAreas) {
    if (candidates.length > 0) break
    try {
      // 使用者指定要查的路線，公路客運也可以等一下名額
      const options = { priority: area === 'InterCity' ? 'extra' : 'core' }
      const [stops, eta] = await Promise.all([
        loadTdxRouteStops(area, name, options),
        loadTdxRouteByName(area, name, options),
      ])
      for (const stop of stops) {
        const { PositionLat: lat, PositionLon: lng } = stop.StopPosition ?? {}
        if (!lat) continue
        for (const bus of eta.byStop.get(stop.StopUID) ?? []) {
          const params = {
            area,
            route: bus.routeId,
            dir: bus.goBack,
            stop: stop.StopUID,
            sub: bus.subRouteId,
          }
          add(params, lat, lng)
        }
      }
    } catch (reason) {
      const label = area === 'InterCity' ? '公路客運' : cityName(area)
      console.error(`${label}路線資料抓取失敗`, reason.message)
      error = reason
    }
  }

  candidates.sort((a, b) => a.km - b.km)
  const first = candidates[0]
  if (!first) return { stops: [], error }
  // 另一個方向最近的站（環狀線只有一個方向）
  const other = candidates.find((candidate) => candidate.params.dir !== first.params.dir)
  return { stops: [first, other].filter(Boolean).map((candidate) => candidate.params), error }
}

// 找不到路線時，名稱相近的路線（數字部分相同），例如找「307」時建議「307莒光」、找「25」時建議「紅25」
// 雙北只建議 3 公里內有站的路線；雙北以外用該縣市的路線清單（每天 1 次呼叫，查公車時也會用到）
const MAX_SUGGESTIONS = 4
const routeNumber = (name) => /\d+/.exec(name)?.[0] ?? null

export const suggestRoutes = async (query, name) => {
  const number = routeNumber(name)
  if (!number) return []
  const isSimilar = (candidate) => candidate !== name && routeNumber(candidate) === number
  const { latitude, longitude } = query
  const names = new Set()

  const results = await Promise.allSettled(cities.map((city) => city.loadStops()))
  const backupAreas = backupAreasFor(query, results)
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    const network = result.value
    const ids = new Set(
      [...network.routes.values()]
        .filter((route) => isSimilar(normalizeRoute(route.name)))
        .map((route) => route.id),
    )
    if (ids.size === 0) continue
    for (const stop of network.stops) {
      if (!ids.has(stop.routeId)) continue
      if (distance(stop.lat, stop.lng, latitude, longitude, 'K') > LINE_KM) continue
      names.add(normalizeRoute(network.routes.get(stop.routeId).name))
    }
  }
  const isTdxCity = query.city && !DOUBLE_TAIPEI.includes(query.city) && hasTdxKey()
  if (isTdxCity || backupAreas.includes(query.city)) {
    const routes = await loadTdxRoutes(query.city).catch(() => new Map())
    for (const route of routes.values()) {
      const candidate = normalizeRoute(route.name)
      if (isSimilar(candidate)) names.add(candidate)
    }
  }
  return [...names]
    .filter(isSafeRouteName)
    .sort((a, b) => a.length - b.length || a.localeCompare(b, 'zh-TW'))
    .slice(0, MAX_SUGGESTIONS)
}

// 這個縣市的市區公車有沒有這條路線（資料都有快取，接著查詢時不用再抓）；查不到時當作沒有
const hasCityRoute = async (city, name) => {
  try {
    if (!DOUBLE_TAIPEI.includes(city)) {
      return (await loadTdxRouteStops(city, name, tdxOptions(city))).length > 0
    }
    const networks = await Promise.all(cities.map((value) => value.loadStops()))
    return networks.some((network) => {
      return [...network.routes.values()].some((route) => normalizeRoute(route.name) === name)
    })
  } catch {
    return false
  }
}

// ---- 查詢附近公車 ----

// 查不到時的回覆；還能擴大範圍時多一個「擴大到 3 公里」按鈕
const emptyReply = (text, query, radius) => {
  if (radius >= EXPAND_KM) return text
  const action = refreshAction(
    'bus',
    { ...query, radius: EXPAND_KM },
    `擴大到 ${EXPAND_KM} 公里查詢公車站牌`,
    `擴大到 ${EXPAND_KM} 公里`,
  )
  return { type: 'text', text, quickReply: { items: [quickReplyItem(action)] } }
}

// 站牌的代號，給「看全部路線」按鈕找回同一個站牌：雙北用實體站牌編號，TDX 用第一個站位
// 不是英數字（按鈕資料不接受）時回傳 null，就不顯示按鈕
const placeKey = (place) => {
  const key = String(place.locationId ?? place.stops[0]?.id ?? '')
  return /^[\w-]{1,40}$/.test(key) ? key : null
}

// 同一條路線、同一個方向的資料可能重複（例如合併的站位都有這條路線），只留一筆
const unique = (buses, keyOf) => {
  const seen = new Set()
  return buses.filter((bus) => {
    const key = keyOf(bus)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// query 是 { latitude, longitude, city, radius }；city 是 TDX 縣市代碼
export default async (event, query = event.message) => {
  try {
    const { latitude, longitude } = query
    // 指定路線時（例如「台北101 307」）只列出經過這條路線的站牌；站牌比較少，預設找 3 公里內
    const routeName = query.route ? normalizeRoute(query.route) : null
    const defaultRadius = routeName ? EXPAND_KM : NEARBY_KM
    const radius = query.radius ?? defaultRadius
    // 雙北的到站資料和站牌資料同時開始抓（快取中就不會重抓），伺服器剛啟動時少等幾秒
    prefetchBus()
    // 雙北以外加上該縣市的市區公車；知道縣市（在臺灣）時再加上公路客運
    let tdxAreas =
      query.city && hasTdxKey()
        ? [...(DOUBLE_TAIPEI.includes(query.city) ? [] : [query.city]), 'InterCity']
        : []
    // 指定的路線是市區公車時，不用再查公路客運，省 TDX 額度
    if (
      routeName &&
      tdxAreas.includes('InterCity') &&
      (await hasCityRoute(query.city, routeName))
    ) {
      tdxAreas = tdxAreas.filter((area) => area !== 'InterCity')
    }

    // TDX 的站牌，以及指定路線時這條路線的到站資料
    const loadAreas = (areas) => {
      return Promise.all([
        Promise.allSettled(
          areas.map(async (area) => {
            if (!routeName) return loadTdxPlaces(area, query, radius)
            const stops = await loadTdxRouteStops(area, routeName, tdxOptions(area))
            return groupStations(area, stops)
          }),
        ),
        // TDX 的站牌資料沒有路線，用這條路線的到站資料判斷哪些站位有經過
        Promise.allSettled(
          routeName
            ? areas.map((area) => loadTdxRouteByName(area, routeName, tdxOptions(area)))
            : [],
        ),
      ])
    }
    // 雙北的站牌一律查（在雙北邊界附近也找得到）
    const [taipeiResults, [tdxResults, routeResults]] = await Promise.all([
      Promise.allSettled(cities.map((city) => city.loadStops())),
      loadAreas(tdxAreas),
    ])
    // 雙北的開放資料抓不到、查詢位置又在那個城市時，改查 TDX 的站牌
    const backupAreas = backupAreasFor(query, taipeiResults).filter((area) => {
      return !tdxAreas.includes(area)
    })
    if (backupAreas.length > 0) {
      const [moreResults, moreRoutes] = await loadAreas(backupAreas)
      tdxAreas = [...tdxAreas, ...backupAreas]
      tdxResults.push(...moreResults)
      routeResults.push(...moreRoutes)
    }
    const networks = []
    taipeiResults.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        networks.push({ city: cities[i], network: result.value })
      } else {
        console.error(`${cities[i].name}公車站牌資料抓取失敗`, result.reason?.message)
      }
    })
    const tdxPlaces = new Map()
    let cityError = null
    tdxResults.forEach((result, i) => {
      const area = tdxAreas[i]
      if (result.status === 'fulfilled') {
        tdxPlaces.set(area, result.value)
      } else {
        const name = area === 'InterCity' ? '公路客運' : cityName(area)
        console.error(`${name}公車站牌資料抓取失敗`, result.reason?.message)
        if (area !== 'InterCity') cityError = { area, reason: result.reason }
      }
    })
    // 雙北有城市的資料抓不到（也沒有改用 TDX 補上），查不到可能只是少了那部分資料
    const isPartial = cities.some((city) => {
      return !networks.some((value) => value.city === city) && !tdxPlaces.has(city.tdx)
    })

    const routeEtaByArea = new Map()
    let routeError = null
    routeResults.forEach((result, i) => {
      if (result.status === 'fulfilled') routeEtaByArea.set(tdxAreas[i], result.value)
      else routeError = result.reason
    })
    const routesByCity = new Map(networks.map(({ city, network }) => [city, network.routes]))
    const servesRoute = (stop) => {
      if (!routeName) return true
      if (stop.area) return routeEtaByArea.get(stop.area)?.stopIds.has(stop.id) ?? false
      return normalizeRoute(routesByCity.get(stop.city)?.get(stop.routeId)?.name) === routeName
    }

    const nearby = (places) => {
      return places
        .map((place) => {
          return { ...place, distance: distance(place.lat, place.lng, latitude, longitude, 'K') }
        })
        .filter((place) => place.distance <= radius)
    }
    // 公路客運，以及改用 TDX 補上的雙北資料：和其他站牌同名又很近時併進同一張卡片
    const isAttached = (area) => area === 'InterCity' || backupAreas.includes(area)
    const placesOf = (filter) => {
      return [...tdxPlaces].filter(([area]) => filter(area)).flatMap(([, places]) => places)
    }
    const local = nearby([...mergePlaces(networks), ...placesOf((area) => !isAttached(area))])
    const candidates = attachIntercity(local, nearby(placesOf(isAttached)))
      .map((place) => ({ ...place, stops: place.stops.filter(servesRoute) }))
      .filter((place) => place.stops.length > 0)
      .sort((a, b) => a.distance - b.distance)
    // 「看全部路線」只留那一個站牌；否則先取最近的 POOL_STOPS 個，查完到站時間再挑
    const nearest = query.stop
      ? candidates.filter((place) => placeKey(place) === query.stop).slice(0, 1)
      : candidates.slice(0, POOL_STOPS)

    if (query.stop && nearest.length === 0) {
      // 站牌資料更新後代號可能變了，或資料暫時抓不到：請使用者重新查附近公車
      const text = isPartial
        ? '部分公車資料暫時無法取得，請稍後再試'
        : '找不到這個站牌，請重新查詢附近公車'
      await event.reply(retryReply(text, 'bus', { ...query, stop: null }))
      return
    }

    if (nearest.length === 0) {
      // 有資料抓不到時，查不到可能只是少了那部分資料，不要說附近沒有站牌
      if (cityError) {
        await event.reply(
          tdxUnavailableText(`${cityName(cityError.area)}的公車資料`, cityError.reason),
        )
      } else if (routeName) {
        // 建議名稱相近的路線，點了直接查
        const suggestions = await suggestRoutes(query, routeName)
        const items = suggestions.map((name) => {
          return quickReplyItem(
            refreshAction('bus', { ...query, route: name }, `查詢附近經過 ${name} 的站牌`, name),
          )
        })
        if (radius < EXPAND_KM) {
          items.push(
            quickReplyItem(
              refreshAction(
                'bus',
                { ...query, radius: EXPAND_KM },
                `擴大到 ${EXPAND_KM} 公里查詢`,
                `擴大到 ${EXPAND_KM} 公里`,
              ),
            ),
          )
        }
        // 有資料抓不到時，查不到可能只是少了那部分資料；仍然附上抓得到的相近路線
        let text
        if (routeError) {
          text = tdxUnavailableText(`${routeName} 的路線資料`, routeError)
          if (suggestions.length > 0) text += `\n要找的是不是：${suggestions.join('、')}？`
        } else {
          const hint = suggestions.length > 0 ? `，要找的是不是：${suggestions.join('、')}？` : ''
          const partial = isPartial ? '部分公車資料暫時無法取得，目前' : ''
          text = `${partial}附近 ${radius} 公里內沒有經過 ${routeName} 的站牌${hint}`
        }
        await event.reply({
          type: 'text',
          text,
          ...(items.length > 0 ? { quickReply: { items } } : {}),
        })
      } else if (isPartial) {
        await event.reply('部分公車資料暫時無法取得，請稍後再試')
      } else {
        const text = hasTdxKey()
          ? `附近 ${radius} 公里內查無公車站牌`
          : `附近 ${radius} 公里內查無公車站牌（目前只提供臺北市與新北市的公車資料）`
        await event.reply(emptyReply(text, query, radius))
      }
      return
    }

    // 只抓附近站牌用得到的資料，避免一個城市更新中拖慢另一個城市
    const stopsOf = (filter) => nearest.flatMap((place) => place.stops.filter(filter))
    const neededCities = [...new Set(stopsOf((s) => s.city).map((s) => s.city))]
    const neededAreas = [...new Set(stopsOf((s) => s.area).map((s) => s.area))]
    const [etaEntries, areaEntries] = await Promise.all([
      Promise.all(
        neededCities.map(async (city) => {
          try {
            return [city, await city.loadEta()]
          } catch (error) {
            console.error(error.message)
            // 改向 TDX 查附近這幾個站位的到站時間
            if (!hasTdxKey()) return [city, null]
            const ids = stopsOf((s) => s.city === city).map((s) => s.id)
            const backup = await loadTdxBackupEta(city, ids).catch((backupError) => {
              console.error(`${city.name}公車到站資料改查 TDX 也失敗`, backupError.message)
              return null
            })
            return [city, backup]
          }
        }),
      ),
      Promise.all(
        neededAreas.map(async (area) => {
          const ids = stopsOf((s) => s.area === area).map((s) => s.id)
          const name = area === 'InterCity' ? '公路客運' : cityName(area)
          // 先排到站時間、再排路線清單：TDX 名額不夠時（例如伺服器剛啟動，還沒有快取），少抓的是路線清單
          // 路線清單只用來顯示「往 ○○」，抓不到時仍然顯示到站時間（到站資料本身就有路線名稱）
          // 指定路線時，到站時間前面已經抓好了
          const eta = routeName ? null : loadTdxEta(area, ids)
          const routes = loadTdxRoutes(area).catch((error) => {
            console.error(`${name}路線資料抓取失敗，不顯示往哪裡`, error.message)
            return new Map()
          })
          try {
            await eta
            return [area, await routes]
          } catch (error) {
            console.error(`${name}公車到站資料抓取失敗`, error.message)
            return [area, null]
          }
        }),
      ),
    ])
    const etaByCity = new Map(etaEntries)
    const routesByArea = new Map(areaEntries)

    // 每個站位的 { at, buses }；抓不到的回傳 null
    const etaOf = (stop) => {
      if (stop.area) {
        if (!routesByArea.get(stop.area)) return null
        if (!routeName) return tdxEtaCache.get(stop.id) ?? null
        const eta = routeEtaByArea.get(stop.area)
        return eta ? { at: eta.at, buses: eta.byStop.get(stop.id) ?? [] } : null
      }
      const eta = etaByCity.get(stop.city)
      return eta ? { at: eta.at, buses: eta.byStop.get(stop.id) ?? [] } : null
    }
    const routesOf = (stop) => {
      return (stop.area ? routesByArea.get(stop.area) : routesByCity.get(stop.city)) ?? new Map()
    }

    const usedEtas = nearest.flatMap((place) => place.stops.map(etaOf)).filter(Boolean)
    if (usedEtas.length === 0) {
      await event.reply('公車到站資料更新中，請稍後再試')
      return
    }
    const pool = nearest.map((place) => {
      // 這個站牌用到的到站資料時間，卡片上的更新時間取顯示的站牌裡最舊的一份
      const etaAts = place.stops
        .map(etaOf)
        .filter(Boolean)
        .map((eta) => eta.at)
      const allRoutes = place.stops.flatMap((stop) => {
        const eta = etaOf(stop)
        if (!eta) return []
        // 扣掉抓取後經過的時間
        const elapsed = Math.round((Date.now() - eta.at) / 1000)
        return eta.buses.map((record) => {
          // 雙北的方向以站位資料為準；TDX 的到站資料本身的方向就是對的
          const bus = stop.goBack ? { ...record, goBack: stop.goBack } : record
          return {
            ...routeLabel(bus, routesOf(stop)),
            ...(bus.status ? { status: bus.status } : { seconds: bus.seconds - elapsed }),
            // 點這一列可以看路線詳細
            detail: {
              area: stop.area ?? stop.city.key,
              route: bus.routeId,
              dir: bus.goBack,
              stop: stop.id,
              sub: bus.subRouteId,
            },
          }
        })
      })

      // 指定路線時只留這條路線（同一個站位可能還有其他路線的到站資料）
      const routes = routeName
        ? allRoutes.filter((bus) => normalizeRoute(bus.route) === routeName)
        : allRoutes

      // 在路上的班次照到站時間排；略過已經離站的
      const running = unique(
        routes.filter((bus) => bus.seconds >= 0).sort((a, b) => a.seconds - b.seconds),
        (bus) => `${bus.route}|${bus.destination}|${Math.round(bus.seconds / 60)}`,
      ).map((bus) => ({ ...bus, eta: etaText(bus.seconds) }))
      // 在路上的路線就不再列出狀態
      const runningRoutes = new Set(running.map((bus) => `${bus.route}|${bus.destination}`))
      // 沒有班次的路線（尚未發車、末班已過等）排在後面，補滿剩下的位置
      const idle = unique(
        routes.filter((bus) => bus.status && !runningRoutes.has(`${bus.route}|${bus.destination}`)),
        (bus) => `${bus.route}|${bus.destination}`,
      )
        .sort((a, b) => a.status.order - b.status.order || a.route.localeCompare(b.route, 'zh-TW'))
        .map(({ status, ...bus }) => ({ ...bus, status: status.text, eta: status.text }))

      const all = [...running, ...idle]
      const buses = all.slice(0, query.stop ? MAX_ALL_BUSES : SHOW_BUSES)
      return {
        key: placeKey(place),
        name: place.name,
        address: place.address,
        lat: place.lat,
        lng: place.lng,
        distance: place.distance,
        // 雙北的到站資料改用 TDX 時，也要標示資料來源
        source: place.stops.some((stop) => stop.city && etaByCity.get(stop.city)?.source === 'tdx')
          ? 'tdx'
          : place.source,
        count: running.length,
        buses,
        // 沒有列出的筆數；routeCount 是這個站牌有幾條路線（同一條路線的不同方向分開算）
        hidden: all.length - buses.length,
        routeCount: new Set(all.map((bus) => `${bus.route}|${bus.destination}`)).size,
        etaAt: Math.min(...etaAts),
      }
    })
    const stops = pickStops(pool, SHOW_STOPS)
    const shownAt = Math.min(...stops.map((stop) => stop.etaAt))
    const etaAt = Number.isFinite(shownAt) ? shownAt : Math.min(...usedEtas.map((eta) => eta.at))

    const cards = {
      type: 'flex',
      altText: altText(`附近${routeName ? ` ${routeName} ` : ''}公車：${summary(stops)}`),
      contents: {
        type: 'carousel',
        contents: stops.map((value) => templateBus(value, { location: query, etaAt })),
      },
    }
    let note = null
    if (query.stop) {
      const [stop] = stops
      note = `「${stop.name}」的全部路線（共 ${stop.routeCount} 條）`
      if (stop.hidden > 0) note += `，太多了只列出前 ${stop.buses.length} 筆`
    } else if (routeName) note = `只列出附近 ${radius} 公里內經過 ${routeName} 的站牌`
    else if (radius !== NEARBY_KM) note = `查詢範圍：附近 ${radius} 公里內`
    await event.reply(note ? [note, cards] : cards)
  } catch (error) {
    console.error('公車查詢失敗', error)
    await event
      .reply(retryReply('公車資料暫時無法取得，請稍後再試', 'bus', query))
      .catch((replyError) => console.error(replyError.message))
  }
}
