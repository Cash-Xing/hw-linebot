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
        if (!routeName) return tdxEtaOf(stop.id)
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
