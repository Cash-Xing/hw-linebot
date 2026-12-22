// 公車路線相關的查詢：路線詳細、直接查路線（離使用者最近、經過這條路線的站）、名稱相近的路線
// 合併雙北的開放資料與 TDX 的資料
import { distance } from '../utils/distance.js'
import { todayTimes } from '../utils/busPosition.js'
import { isSafeRouteName, normalizeRoute } from '../utils/routeQuery.js'
import { cityName, DOUBLE_TAIPEI, hasTdxKey } from '../utils/tdx.js'
import { cities, routeStops } from './busOpenData.js'
import {
  backupAreasFor,
  loadTdxBackupRouteEta,
  loadTdxRouteByName,
  loadTdxRouteDetail,
  loadTdxRoutes,
  loadTdxRouteStops,
  tdxOptions,
} from './busTdx.js'

// ---- 路線詳細：某條路線某個方向依序經過的站，以及各站的到站時間 ----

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

  // 雙北以外：TDX
  return loadTdxRouteDetail({ area, route, dir, stop, sub })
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
export const hasCityRoute = async (city, name) => {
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
