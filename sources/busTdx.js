// 交通部 TDX 的公車資料：雙北以外的市區公車、全台的公路客運（InterCity），以及雙北的開放資料抓不到時的備援
import { distance } from '../utils/distance.js'
import { createCache } from '../utils/cached.js'
import { isSafeRouteName } from '../utils/routeQuery.js'
import {
  anyOfFilter,
  boundsFilter,
  busPath,
  cellBounds,
  DOUBLE_TAIPEI,
  hasTdxKey,
  tdxGet,
} from '../utils/tdx.js'
import { cities, STATUSES } from './busOpenData.js'

// 站牌和路線資料快取一天；到站時間快取 30 秒（和雙北的開放資料相同）
const STOP_CACHE_MS = 24 * 60 * 60 * 1000
const ETA_CACHE_MS = 30 * 1000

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

export const tdxOptions = (area) => {
  return area === 'InterCity' ? { priority: 'extra', wait: false } : { priority: 'core' }
}

// 附近的站牌；同一個站（StationID）的各個站位合併成一個站牌
export const loadTdxPlaces = async (area, location, radius) => {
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
export const groupStations = (area, stops) => {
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
export const loadTdxRouteStops = async (area, name, options) => {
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
export const attachIntercity = (places, intercity) => {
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
export const loadTdxRoutes = async (area) => {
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
export const loadTdxEta = async (area, stopIds) => {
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
export const loadTdxRouteByName = async (area, name, options) => {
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
export const loadTdxBackupEta = async (city, stopIds) => {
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
export const loadTdxBackupRouteEta = async (city, route) => {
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
export const backupAreasFor = (query, results) => {
  if (!hasTdxKey()) return []
  return cities
    .filter((city, i) => results[i].status === 'rejected' && city.tdx === query.city)
    .map((city) => city.tdx)
}

// 這個站位的到站時間 { at, buses }（loadTdxEta 抓過、還沒過期的）；沒有的話回傳 null
export const tdxEtaOf = (stopId) => tdxEtaCache.get(stopId) ?? null

// 路線詳細（雙北以外）：到站資料本身就有站名與站序，1 次呼叫就夠
// 回傳和雙北的路線詳細相同的格式（見 sources/busRoutes.js）；查不到使用者點的那一站時回傳 null
export const loadTdxRouteDetail = async ({ area, route, dir, stop, sub }) => {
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
