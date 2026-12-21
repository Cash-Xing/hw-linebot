import axios from 'axios'
import { gunzipSync } from 'node:zlib'
import { distance } from '../utils/distance.js'
import { cached } from '../utils/cached.js'
import { altText } from '../utils/format.js'
import templateBus from '../templates/bus.js'
import {
  anyOfFilter,
  boundsFilter,
  cellBounds,
  cityName,
  createCache,
  DOUBLE_TAIPEI,
  hasTdxKey,
  tdxGet,
  TdxUnavailableError,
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
const NEARBY_KM = 1
const SHOW_STOPS = 5
const SHOW_BUSES = 5

// 新北市：一次平行抓好幾頁；只要有一頁不滿 1000 筆，就代表已經到最後一頁
const fetchNtpc = async (url) => {
  const rows = []
  for (let start = 0; ; start += PARALLEL_PAGES) {
    const pages = await Promise.all(
      Array.from({ length: PARALLEL_PAGES }, (_, i) =>
        axios.get(url, { params: { page: start + i, size: PAGE_SIZE } }).then((res) => res.data),
      ),
    )
    for (const data of pages) rows.push(...data)
    if (pages.some((data) => data.length < PAGE_SIZE)) return rows
  }
}

// 臺北市：下載 .gz 後解壓縮，資料在 BusInfo 裡；開頭可能有 BOM
const fetchTaipei = async (url) => {
  const { data } = await axios.get(url, { responseType: 'arraybuffer' })
  const text = gunzipSync(Buffer.from(data))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
  return JSON.parse(text).BusInfo ?? []
}

// 兩個城市的欄位名稱只差大小寫，統一整理成同樣的格式
// 站位：{ id, locationId, name, address, lat, lng }；路線：{ id, name, departure, destination }
// 到站：{ stopId, routeId, goBack, estimate }
const cities = [
  {
    name: '新北市',
    fetchStops: async () => {
      const [stops, routes] = await Promise.all([
        fetchNtpc(NTPC_STOPS_URL),
        fetchNtpc(NTPC_ROUTES_URL),
      ])
      return {
        stops: stops.map((stop) => ({
          id: String(stop.id),
          locationId: String(stop.stoplocationid),
          name: stop.namezh,
          address: stop.address,
          lat: Number(stop.latitude),
          lng: Number(stop.longitude),
        })),
        routes: routes.map((route) => ({
          id: String(route.id),
          name: route.namezh,
          departure: route.departurezh,
          destination: route.destinationzh,
        })),
      }
    },
    fetchEta: async () => {
      const records = await fetchNtpc(NTPC_ETA_URL)
      return records.map((record) => ({
        stopId: String(record.stopid),
        routeId: String(record.routeid),
        goBack: String(record.goback),
        estimate: String(record.estimatetime),
      }))
    },
  },
  {
    name: '臺北市',
    fetchStops: async () => {
      const [stops, routes] = await Promise.all([
        fetchTaipei(TPE_STOPS_URL),
        fetchTaipei(TPE_ROUTES_URL),
      ])
      return {
        stops: stops.map((stop) => ({
          id: String(stop.Id),
          locationId: String(stop.stopLocationId),
          name: stop.nameZh,
          address: stop.address,
          lat: Number(stop.latitude),
          lng: Number(stop.longitude),
        })),
        routes: routes.map((route) => ({
          id: String(route.Id),
          name: route.nameZh,
          departure: route.departureZh,
          destination: route.destinationZh,
        })),
      }
    },
    fetchEta: async () => {
      const records = await fetchTaipei(TPE_ETA_URL)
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
  city.loadStops = cached(async () => {
    const { stops, routes } = await city.fetchStops()
    return {
      stops,
      routes: new Map(routes.map((route) => [route.id, route])),
    }
  }, STOP_CACHE_MS)

  // 最近一份完整的到站資料 { at: 抓取時間, byStop }
  let lastEta = null

  // 回傳完整的到站資料；等太久仍不完整時拋出錯誤（不會被快取，下次查詢會重新抓）
  city.loadEta = cached(async () => {
    const stopCount = (await city.loadStops()).stops.length
    const deadline = Date.now() + ETA_WAIT_MS
    let previousCount = 0

    for (;;) {
      const at = Date.now()
      // 更新期間偶爾會抓取失敗，當成不完整再試一次
      const records = await city.fetchEta().catch(() => [])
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
  }, ETA_CACHE_MS)

  // 先載入站牌資料，讓第一次查詢不用等太久
  city.loadStops().catch((error) => {
    console.error(`${city.name}公車站牌資料預先載入失敗`, error.message)
  })
}

// 使用者按下查詢、還在選位置時先抓到站資料，傳來位置時就不用等；失敗時查詢會再抓一次
export const prefetchBus = () => {
  for (const city of cities) city.loadEta().catch(() => {})
}

// 同一個實體站牌（stopLocationId，雙北共用同一套編號）可能有兩個城市的路線，合併成一個站牌
const mergePlaces = (networks) => {
  const byLocation = new Map()
  for (const { city, network } of networks) {
    for (const stop of network.stops) {
      if (!byLocation.has(stop.locationId)) {
        byLocation.set(stop.locationId, {
          name: stop.name,
          // 地址後面有方向，例如「鄭州路8號(向東)」，用來分辨同名的站牌；拿掉開頭的縣市
          address: (stop.address ?? '').replace(/^(新北市|臺北市|台北市)/, ''),
          lat: stop.lat,
          lng: stop.lng,
          stops: [],
        })
      }
      byLocation.get(stop.locationId).stops.push({ city, id: stop.id })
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

const etaText = (seconds) => {
  return seconds < 60 ? '進站中' : `${Math.round(seconds / 60)} 分`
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

// ---- 雙北以外：交通部 TDX（每次查詢約 2 次呼叫：附近站牌、這些站牌的到站時間；路線每個縣市每天 1 次） ----
const tdxPlacesCache = createCache(STOP_CACHE_MS)
const tdxRoutesCache = createCache(STOP_CACHE_MS, 50)
const tdxEtaCache = createCache(ETA_CACHE_MS, 5000)
// 一次最多查這麼多個站位的到站時間，控制條件長度
const TDX_ETA_LIMIT = 60
// TDX 的 StopStatus：0 正常、1 尚未發車、2 交管不停靠、3 末班車已過、4 今日未營運
const TDX_STATUSES = { 1: STATUSES['-1'], 2: STATUSES['-2'], 3: STATUSES['-3'], 4: STATUSES['-4'] }

// 附近的站牌；同一個站（StationID）的各個站位合併成一個站牌
const loadTdxPlaces = async (city, location) => {
  const bounds = cellBounds(location, NEARBY_KM)
  const key = `${city}:${bounds.key}`
  const saved = tdxPlacesCache.get(key)
  if (saved) return saved

  const stops = await tdxGet(`/v2/Bus/Stop/City/${city}`, {
    $filter: boundsFilter('StopPosition', bounds),
    $select: 'StopUID,StopName,StopPosition,StopAddress,StationID',
  })
  const byStation = new Map()
  for (const stop of stops) {
    if (!stop.StopPosition?.PositionLat || !stop.StopName?.Zh_tw) continue
    const stationKey = stop.StationID || stop.StopUID
    if (!byStation.has(stationKey)) {
      byStation.set(stationKey, {
        name: stop.StopName.Zh_tw,
        // 地址用來分辨同名的站牌；拿掉開頭的縣市
        address: (stop.StopAddress ?? '').replace(/^.{2}[市縣]/, ''),
        lat: stop.StopPosition.PositionLat,
        lng: stop.StopPosition.PositionLon,
        stops: [],
        source: 'tdx',
      })
    }
    byStation.get(stationKey).stops.push({ tdxCity: city, id: stop.StopUID })
  }
  // 有些縣市同一個站（例如轉運站的各個月台）會拆成好幾個站，名稱相同又在 80 公尺內就合併
  const places = []
  for (const station of byStation.values()) {
    const same = places.find(
      (place) =>
        place.name === station.name &&
        distance(place.lat, place.lng, station.lat, station.lng, 'K') <= 0.08,
    )
    if (same) same.stops.push(...station.stops)
    else places.push(station)
  }
  tdxPlacesCache.set(key, places)
  return places
}

// 路線名稱與起訖站，給「往 ○○」用
const loadTdxRoutes = async (city) => {
  const saved = tdxRoutesCache.get(city)
  if (saved) return saved
  const routes = await tdxGet(`/v2/Bus/Route/City/${city}`, {
    $select: 'RouteUID,RouteName,DepartureStopNameZh,DestinationStopNameZh',
  })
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
  tdxRoutesCache.set(city, byId)
  return byId
}

// 補齊這些站位的到站時間，存在快取：站位 ID → { at, buses }
const loadTdxEta = async (city, stopIds) => {
  const missing = stopIds.filter((id) => tdxEtaCache.get(id) === undefined).slice(0, TDX_ETA_LIMIT)
  if (missing.length === 0) return
  const records = await tdxGet(`/v2/Bus/EstimatedTimeOfArrival/City/${city}`, {
    $filter: anyOfFilter('StopUID', missing),
    $select: 'StopUID,RouteUID,RouteName,Direction,EstimateTime,StopStatus',
  })
  const at = Date.now()
  const byStop = new Map(missing.map((id) => [id, []]))
  for (const record of records) {
    const status = TDX_STATUSES[record.StopStatus]
    const isRunning = record.StopStatus === 0 && Number.isFinite(record.EstimateTime)
    if (!isRunning && !status) continue
    byStop.get(record.StopUID)?.push({
      routeId: record.RouteUID,
      routeName: record.RouteName?.Zh_tw,
      // Direction 0 是去程（往終點站）、1 是返程（往起點站），和雙北的 goBack 相同
      goBack: String(record.Direction === 1 ? 1 : 0),
      ...(isRunning ? { seconds: record.EstimateTime } : { status }),
    })
  }
  for (const [id, buses] of byStop) tdxEtaCache.set(id, { at, buses })
}

// location 是 { latitude, longitude, city }；city 是 TDX 縣市代碼，雙北以外才會用到
export default async (event, location = event.message) => {
  try {
    const { latitude, longitude } = location
    const tdxCity =
      location.city && !DOUBLE_TAIPEI.includes(location.city) && hasTdxKey() ? location.city : null

    // 雙北的站牌一律查（在雙北邊界附近也找得到）；雙北以外再加上該縣市的 TDX 站牌
    const [taipeiResults, tdxResult] = await Promise.all([
      Promise.allSettled(cities.map((city) => city.loadStops())),
      tdxCity
        ? loadTdxPlaces(tdxCity, location).then(
            (places) => ({ places }),
            (error) => {
              console.error(`${cityName(tdxCity)}公車站牌資料抓取失敗`, error.message)
              return { error }
            },
          )
        : { places: [] },
    ])
    const networks = []
    taipeiResults.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        networks.push({ city: cities[i], network: result.value })
      } else {
        console.error(`${cities[i].name}公車站牌資料抓取失敗`, result.reason?.message)
      }
    })

    if (networks.length === 0 && !tdxResult.places?.length) {
      await event.reply('公車站牌資料暫時無法取得，請稍後再試')
      return
    }

    const nearest = [...mergePlaces(networks), ...(tdxResult.places ?? [])]
      .map((place) => {
        return { ...place, distance: distance(place.lat, place.lng, latitude, longitude, 'K') }
      })
      .filter((place) => place.distance <= NEARBY_KM)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, SHOW_STOPS)

    if (nearest.length === 0) {
      // 有資料抓不到時，查不到可能只是少了那部分資料，不要說附近沒有站牌
      let message = hasTdxKey()
        ? `附近 ${NEARBY_KM} 公里內查無公車站牌`
        : `附近 ${NEARBY_KM} 公里內查無公車站牌（目前只提供臺北市與新北市的公車資料）`
      if (tdxResult.error) {
        message = `雙北以外的公車資料暫時查不到${
          tdxResult.error instanceof TdxUnavailableError
            ? '（查詢的人比較多，或本月的免費額度已用完）'
            : ''
        }，請稍後再試`
      } else if (networks.length < cities.length) {
        message = '部分公車資料暫時無法取得，請稍後再試'
      }
      await event.reply(message)
      return
    }

    // 只抓附近站牌用得到的城市的到站資料，避免一個城市更新中拖慢另一個城市
    const neededCities = [
      ...new Set(nearest.flatMap((place) => place.stops.map((s) => s.city).filter(Boolean))),
    ]
    const tdxStopIds = nearest.flatMap((place) =>
      place.stops.filter((s) => s.tdxCity).map((s) => s.id),
    )
    const [etaEntries, tdxRoutes] = await Promise.all([
      Promise.all(
        neededCities.map(async (city) => [
          city,
          await city.loadEta().catch((error) => {
            console.error(error.message)
            return null
          }),
        ]),
      ),
      tdxStopIds.length > 0
        ? Promise.all([loadTdxRoutes(tdxCity), loadTdxEta(tdxCity, tdxStopIds)])
            .then(([routes]) => routes)
            .catch((error) => {
              console.error(`${cityName(tdxCity)}公車到站資料抓取失敗`, error.message)
              return null
            })
        : null,
    ])
    const etaByCity = new Map(etaEntries)

    // 每個站位的 { at, buses }；抓不到的回傳 null
    const etaOf = (stop) => {
      if (stop.tdxCity) return tdxRoutes ? (tdxEtaCache.get(stop.id) ?? null) : null
      const eta = etaByCity.get(stop.city)
      return eta ? { at: eta.at, buses: eta.byStop.get(stop.id) ?? [] } : null
    }
    const routesOf = (stop) => (stop.tdxCity ? tdxRoutes : routesByCity.get(stop.city))
    const routesByCity = new Map(networks.map(({ city, network }) => [city, network.routes]))

    const usedEtas = nearest.flatMap((place) => place.stops.map(etaOf)).filter(Boolean)
    if (usedEtas.length === 0) {
      await event.reply('公車到站資料更新中，請稍後再試')
      return
    }
    // 卡片上顯示的更新時間，取用到的資料裡最舊的一份
    const etaAt = Math.min(...usedEtas.map((eta) => eta.at))

    const stops = nearest.map((place) => {
      const routes = place.stops.flatMap((stop) => {
        const eta = etaOf(stop)
        if (!eta) return []
        // 扣掉抓取後經過的時間
        const elapsed = Math.round((Date.now() - eta.at) / 1000)
        return eta.buses.map((bus) => ({
          ...routeLabel(bus, routesOf(stop) ?? new Map()),
          ...(bus.status ? { status: bus.status } : { seconds: bus.seconds - elapsed }),
        }))
      })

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

      return {
        name: place.name,
        address: place.address,
        lat: place.lat,
        lng: place.lng,
        distance: place.distance,
        source: place.source,
        count: running.length,
        buses: [...running, ...idle].slice(0, SHOW_BUSES),
      }
    })

    await event.reply({
      type: 'flex',
      altText: altText(`附近公車：${summary(stops)}`),
      contents: {
        type: 'carousel',
        contents: stops.map((value) => templateBus(value, { location, etaAt })),
      },
    })
  } catch (error) {
    console.error(error)
  }
}
