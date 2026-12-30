// 查詢附近公車：找附近的站牌（雙北的開放資料、TDX），抓到站時間，回覆站牌卡片
import { distance } from '../utils/distance.js'
import { altText } from '../utils/format.js'
import { etaText } from '../utils/busPosition.js'
import { quickReplyItem, refreshAction, retryReply } from '../utils/refresh.js'
import { pickStops } from '../utils/stopOrder.js'
import { normalizeRoute } from '../utils/routeQuery.js'
import templateBus from '../templates/bus.js'
import { cityName, DOUBLE_TAIPEI, hasTdxKey, tdxUnavailableText } from '../utils/tdx.js'
import { cities, mergePlaces, prefetchBus } from '../sources/busOpenData.js'
import {
  attachIntercity,
  backupAreasFor,
  groupStations,
  loadTdxBackupEta,
  loadTdxEta,
  loadTdxPlaces,
  loadTdxRouteByName,
  loadTdxRoutes,
  loadTdxRouteStops,
  tdxEtaOf,
  tdxOptions,
} from '../sources/busTdx.js'
import { hasCityRoute, suggestRoutes } from '../sources/busRoutes.js'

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

// ---- 查詢附近公車 ----
// 流程：附近站牌的資料（loadStopData、nearbyPlaces）→ 這些站牌的到站時間（loadEtas）
// → 每個站牌整理成卡片的資料（toStop）→ 回覆（stopsReply）；查不到站牌時回覆 notFoundReply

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

// 要查 TDX 的哪些區域：雙北以外加上該縣市的市區公車；知道縣市（在臺灣）時再加上公路客運
// 指定的路線是市區公車時，不用再查公路客運，省 TDX 額度
const tdxAreasFor = async (query, routeName) => {
  if (!query.city || !hasTdxKey()) return []
  const areas = [...(DOUBLE_TAIPEI.includes(query.city) ? [] : [query.city]), 'InterCity']
  if (routeName && (await hasCityRoute(query.city, routeName))) {
    return areas.filter((area) => area !== 'InterCity')
  }
  return areas
}

// TDX 的站牌，以及指定路線時這條路線的到站資料
// （TDX 的站牌資料沒有路線，用這條路線的到站資料判斷哪些站位有經過）
// 回傳兩個 Promise.allSettled 的結果，順序和 areas 相同
const loadTdxAreas = (areas, query, radius, routeName) => {
  return Promise.all([
    Promise.allSettled(
      areas.map(async (area) => {
        if (!routeName) return loadTdxPlaces(area, query, radius)
        const stops = await loadTdxRouteStops(area, routeName, tdxOptions(area))
        return groupStations(area, stops)
      }),
    ),
    Promise.allSettled(
      routeName ? areas.map((area) => loadTdxRouteByName(area, routeName, tdxOptions(area))) : [],
    ),
  ])
}

// 站牌資料：雙北的開放資料一律查（在雙北邊界附近也找得到），加上 TDX 的區域
// 某部分抓不到時仍然回傳其他部分，另外記下：
// cityError：雙北以外的市區公車抓不到；isPartial：雙北有城市的資料抓不到（也沒有改用 TDX 補上）；
// routeError：指定路線時，這條路線的到站資料抓不到
const loadStopData = async (query, radius, routeName) => {
  let tdxAreas = await tdxAreasFor(query, routeName)
  const [taipeiResults, [tdxResults, routeResults]] = await Promise.all([
    Promise.allSettled(cities.map((city) => city.loadStops())),
    loadTdxAreas(tdxAreas, query, radius, routeName),
  ])
  // 雙北的開放資料抓不到、查詢位置又在那個城市時，改查 TDX 的站牌
  const backupAreas = backupAreasFor(query, taipeiResults).filter((area) => {
    return !tdxAreas.includes(area)
  })
  if (backupAreas.length > 0) {
    const [moreResults, moreRoutes] = await loadTdxAreas(backupAreas, query, radius, routeName)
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
  const isPartial = cities.some((city) => {
    return !networks.some((value) => value.city === city) && !tdxPlaces.has(city.tdx)
  })
  const routeEtaByArea = new Map()
  let routeError = null
  routeResults.forEach((result, i) => {
    if (result.status === 'fulfilled') routeEtaByArea.set(tdxAreas[i], result.value)
    else routeError = result.reason
  })
  return {
    networks,
    // 雙北各城市的路線清單
    routesByCity: new Map(networks.map(({ city, network }) => [city, network.routes])),
    tdxPlaces,
    backupAreas,
    routeEtaByArea,
    cityError,
    isPartial,
    routeError,
  }
}

// radius 公里內、經過指定路線（沒有指定就是全部）的站牌，最近的在前面
// 公路客運，以及改用 TDX 補上的雙北資料：和其他站牌同名又很近時併進同一張卡片
const nearbyPlaces = (data, query, radius, routeName) => {
  const { latitude, longitude } = query
  const servesRoute = (stop) => {
    if (!routeName) return true
    if (stop.area) return data.routeEtaByArea.get(stop.area)?.stopIds.has(stop.id) ?? false
    return normalizeRoute(data.routesByCity.get(stop.city)?.get(stop.routeId)?.name) === routeName
  }
  const nearby = (places) => {
    return places
      .map((place) => {
        return { ...place, distance: distance(place.lat, place.lng, latitude, longitude, 'K') }
      })
      .filter((place) => place.distance <= radius)
  }
  const isAttached = (area) => area === 'InterCity' || data.backupAreas.includes(area)
  const placesOf = (filter) => {
    return [...data.tdxPlaces].filter(([area]) => filter(area)).flatMap(([, places]) => places)
  }
  const local = nearby([...mergePlaces(data.networks), ...placesOf((area) => !isAttached(area))])
  return attachIntercity(local, nearby(placesOf(isAttached)))
    .map((place) => ({ ...place, stops: place.stops.filter(servesRoute) }))
    .filter((place) => place.stops.length > 0)
    .sort((a, b) => a.distance - b.distance)
}

// 指定路線卻找不到站牌：建議名稱相近的路線，點了直接查
const routeNotFoundReply = async (query, radius, routeName, { isPartial, routeError }) => {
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
  return { type: 'text', text, ...(items.length > 0 ? { quickReply: { items } } : {}) }
}

// 查不到站牌時的回覆
// 有資料抓不到時，查不到可能只是少了那部分資料，不要說附近沒有站牌
const notFoundReply = (query, radius, routeName, data) => {
  if (query.stop) {
    // 「看全部路線」：站牌資料更新後代號可能變了，或資料暫時抓不到，請使用者重新查附近公車
    const text = data.isPartial
      ? '部分公車資料暫時無法取得，請稍後再試'
      : '找不到這個站牌，請重新查詢附近公車'
    return retryReply(text, 'bus', { ...query, stop: null })
  }
  if (data.cityError) {
    return tdxUnavailableText(`${cityName(data.cityError.area)}的公車資料`, data.cityError.reason)
  }
  if (routeName) return routeNotFoundReply(query, radius, routeName, data)
  if (data.isPartial) return retryReply('部分公車資料暫時無法取得，請稍後再試', 'bus', query)
  const text = hasTdxKey()
    ? `附近 ${radius} 公里內查無公車站牌`
    : `附近 ${radius} 公里內查無公車站牌（目前只提供臺北市與新北市的公車資料）`
  return emptyReply(text, query, radius)
}

// 新北市的到站資料更新時會先清空，約 30 秒才補齊。等這麼久還沒補齊就同時向 TDX 查，先拿到的先用
// （補齊前查得到的站位是零散的，不能只等附近的站位：2026-12-30 實測多半要到整份補齊才完整）
const ETA_BACKUP_AFTER_MS = 6 * 1000

// 雙北某個城市的到站時間；開放資料抓不到或太久時，改向 TDX 查附近這幾個站位。都查不到時回傳 null
const loadCityEta = async (city, ids) => {
  const open = city.loadEta()
  const loadBackup = () => {
    return loadTdxBackupEta(city, ids).catch((error) => {
      console.error(`${city.name}公車到站資料改查 TDX 也失敗`, error.message)
      throw error
    })
  }
  try {
    if (!hasTdxKey()) return await open
    let timer
    const slow = new Promise((resolve) => {
      timer = setTimeout(resolve, ETA_BACKUP_AFTER_MS, null)
    })
    const eta = await Promise.race([open, slow]).finally(() => clearTimeout(timer))
    if (eta) return eta
  } catch (error) {
    console.error(error.message)
    return hasTdxKey() ? loadBackup().catch(() => null) : null
  }
  return Promise.any([open, loadBackup()]).catch(() => null)
}

// 這些站牌的到站時間：只抓用得到的資料，避免一個城市更新中拖慢另一個城市
// 回傳 { etaOf, routesOf, isBackupEta }，參數都是站位：
// etaOf 是 { at, buses }（抓不到時是 null）；routesOf 是路線清單（給「往 ○○」用）；
// isBackupEta 是雙北的到站資料是不是改用 TDX 的
const loadEtas = async (places, routeName, data) => {
  const stopsOf = (filter) => places.flatMap((place) => place.stops.filter(filter))
  const neededCities = [...new Set(stopsOf((s) => s.city).map((s) => s.city))]
  const neededAreas = [...new Set(stopsOf((s) => s.area).map((s) => s.area))]
  const [etaEntries, areaEntries] = await Promise.all([
    Promise.all(
      neededCities.map(async (city) => {
        const ids = stopsOf((s) => s.city === city).map((s) => s.id)
        return [city, await loadCityEta(city, ids)]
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

  const etaOf = (stop) => {
    if (stop.area) {
      if (!routesByArea.get(stop.area)) return null
      if (!routeName) return tdxEtaOf(stop.id)
      const eta = data.routeEtaByArea.get(stop.area)
      return eta ? { at: eta.at, buses: eta.byStop.get(stop.id) ?? [] } : null
    }
    const eta = etaByCity.get(stop.city)
    return eta ? { at: eta.at, buses: eta.byStop.get(stop.id) ?? [] } : null
  }
  const routesOf = (stop) => {
    return (stop.area ? routesByArea.get(stop.area) : data.routesByCity.get(stop.city)) ?? new Map()
  }
  const isBackupEta = (stop) => Boolean(stop.city) && etaByCity.get(stop.city)?.source === 'tdx'
  return { etaOf, routesOf, isBackupEta }
}

// 一個站位的所有班次（扣掉到站資料更新後經過的時間）；點一列可以看路線詳細
const busesOf = (stop, { etaOf, routesOf }) => {
  const eta = etaOf(stop)
  if (!eta) return []
  const elapsed = Math.round((Date.now() - eta.at) / 1000)
  return eta.buses.map((record) => {
    // 雙北的方向以站位資料為準；TDX 的到站資料本身的方向就是對的
    const bus = stop.goBack ? { ...record, goBack: stop.goBack } : record
    return {
      ...routeLabel(bus, routesOf(stop)),
      ...(bus.status ? { status: bus.status } : { seconds: bus.seconds - elapsed }),
      detail: {
        area: stop.area ?? stop.city.key,
        route: bus.routeId,
        dir: bus.goBack,
        stop: stop.id,
        sub: bus.subRouteId,
      },
    }
  })
}

// 班次的排列：在路上的照到站時間排（略過已經離站的），
// 沒有班次的路線（尚未發車、末班已過等）排在後面；在路上的路線就不再列出狀態
// 回傳 { running: 在路上的班次, all: 全部 }
const sortBuses = (buses) => {
  const running = unique(
    buses.filter((bus) => bus.seconds >= 0).sort((a, b) => a.seconds - b.seconds),
    (bus) => `${bus.route}|${bus.destination}|${Math.round(bus.seconds / 60)}`,
  ).map((bus) => ({ ...bus, eta: etaText(bus.seconds) }))
  const runningRoutes = new Set(running.map((bus) => `${bus.route}|${bus.destination}`))
  const idle = unique(
    buses.filter((bus) => bus.status && !runningRoutes.has(`${bus.route}|${bus.destination}`)),
    (bus) => `${bus.route}|${bus.destination}`,
  )
    .sort((a, b) => a.status.order - b.status.order || a.route.localeCompare(b.route, 'zh-TW'))
    .map(({ status, ...bus }) => ({ ...bus, status: status.text, eta: status.text }))
  return { running, all: [...running, ...idle] }
}

// 一個站牌的卡片資料；limit 是最多列出幾筆班次
const toStop = (place, etas, routeName, limit) => {
  const allBuses = place.stops.flatMap((stop) => busesOf(stop, etas))
  // 指定路線時只留這條路線（同一個站位可能還有其他路線的到站資料）
  const buses = routeName
    ? allBuses.filter((bus) => normalizeRoute(bus.route) === routeName)
    : allBuses
  const { running, all } = sortBuses(buses)
  const shown = all.slice(0, limit)
  return {
    key: placeKey(place),
    name: place.name,
    address: place.address,
    lat: place.lat,
    lng: place.lng,
    distance: place.distance,
    // 雙北的到站資料改用 TDX 時，也要標示資料來源
    source: place.stops.some(etas.isBackupEta) ? 'tdx' : place.source,
    count: running.length,
    buses: shown,
    // 沒有列出的筆數；routeCount 是這個站牌有幾條路線（同一條路線的不同方向分開算）
    hidden: all.length - shown.length,
    routeCount: new Set(all.map((bus) => `${bus.route}|${bus.destination}`)).size,
    // 這個站牌用到的到站資料時間（最舊的一份）
    etaAt: Math.min(
      ...place.stops
        .map(etas.etaOf)
        .filter(Boolean)
        .map((eta) => eta.at),
    ),
  }
}

// 站牌卡片；看全部路線、指定路線、擴大範圍時前面加一句說明
const stopsReply = (stops, query, radius, routeName, etaAt) => {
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
  return note ? [note, cards] : cards
}

// query 是 { latitude, longitude, city, radius }；city 是 TDX 縣市代碼
// 另外可能有 route（指定路線）、stop（看某個站牌的全部路線）
export default async (event, query = event.message) => {
  try {
    // 指定路線時（例如「台北101 307」）只列出經過這條路線的站牌；站牌比較少，預設找 3 公里內
    const routeName = query.route ? normalizeRoute(query.route) : null
    const radius = query.radius ?? (routeName ? EXPAND_KM : NEARBY_KM)
    // 雙北的到站資料和站牌資料同時開始抓（快取中就不會重抓），伺服器剛啟動時少等幾秒
    prefetchBus()

    // 1. 附近的站牌：「看全部路線」只留那一個站牌；否則先取最近的 POOL_STOPS 個，查完到站時間再挑
    const data = await loadStopData(query, radius, routeName)
    const candidates = nearbyPlaces(data, query, radius, routeName)
    const nearest = query.stop
      ? candidates.filter((place) => placeKey(place) === query.stop).slice(0, 1)
      : candidates.slice(0, POOL_STOPS)
    if (nearest.length === 0) {
      await event.reply(await notFoundReply(query, radius, routeName, data))
      return
    }

    // 2. 這些站牌的到站時間
    const etas = await loadEtas(nearest, routeName, data)
    const usedEtas = nearest.flatMap((place) => place.stops.map(etas.etaOf)).filter(Boolean)
    if (usedEtas.length === 0) {
      await event.reply(retryReply('公車到站資料更新中，請稍後再試', 'bus', query))
      return
    }

    // 3. 整理成卡片：有班車在路上的站牌排前面，取前 SHOW_STOPS 個
    const limit = query.stop ? MAX_ALL_BUSES : SHOW_BUSES
    const pool = nearest.map((place) => toStop(place, etas, routeName, limit))
    const stops = pickStops(pool, SHOW_STOPS)
    // 卡片上的更新時間取顯示的站牌裡最舊的一份
    const shownAt = Math.min(...stops.map((stop) => stop.etaAt))
    const etaAt = Number.isFinite(shownAt) ? shownAt : Math.min(...usedEtas.map((eta) => eta.at))
    await event.reply(stopsReply(stops, query, radius, routeName, etaAt))
  } catch (error) {
    console.error('公車查詢失敗', error)
    await event
      .reply(retryReply('公車資料暫時無法取得，請稍後再試', 'bus', query))
      .catch((replyError) => console.error(replyError.message))
  }
}
