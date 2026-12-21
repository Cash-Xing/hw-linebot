import axios from 'axios'
import { gunzipSync } from 'node:zlib'
import { distance } from '../utils/distance.js'
import { cached } from '../utils/cached.js'
import { altText } from '../utils/format.js'
import templateBus from '../templates/bus.js'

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
  // goBack 0 是去程，往終點站；1 是返程，往起點站
  const destination = bus.goBack === '0' ? route?.destination : route?.departure
  return {
    route: route?.name ?? bus.routeId,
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

// location 預設是使用者傳的位置訊息；按「重新整理」時由 postback 帶入
export default async (event, location = event.message) => {
  try {
    const { latitude, longitude } = location

    // 某個城市的資料抓不到時，仍然用其他城市的資料回覆
    const results = await Promise.allSettled(cities.map((city) => city.loadStops()))
    const networks = []
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        networks.push({ city: cities[i], network: result.value })
      } else {
        console.error(`${cities[i].name}公車站牌資料抓取失敗`, result.reason?.message)
      }
    })

    if (networks.length === 0) {
      await event.reply('公車站牌資料暫時無法取得，請稍後再試')
      return
    }

    const nearest = mergePlaces(networks)
      .map((place) => {
        return { ...place, distance: distance(place.lat, place.lng, latitude, longitude, 'K') }
      })
      .filter((place) => place.distance <= NEARBY_KM)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, SHOW_STOPS)

    if (nearest.length === 0) {
      // 有城市的資料抓不到時，查不到可能只是少了那個城市的資料，不要說附近沒有站牌
      await event.reply(
        networks.length < cities.length
          ? '部分公車資料暫時無法取得，請稍後再試'
          : `附近 ${NEARBY_KM} 公里內查無公車站牌（目前只提供臺北市與新北市的公車資料）`,
      )
      return
    }

    // 只抓附近站牌用得到的城市的到站資料，避免一個城市更新中拖慢另一個城市
    const neededCities = [...new Set(nearest.flatMap((place) => place.stops.map((s) => s.city)))]
    const etaByCity = new Map(
      await Promise.all(
        neededCities.map(async (city) => [
          city,
          await city.loadEta().catch((error) => {
            console.error(error.message)
            return null
          }),
        ]),
      ),
    )

    if ([...etaByCity.values()].every((eta) => eta === null)) {
      await event.reply('公車到站資料更新中，請稍後再試')
      return
    }

    // 卡片上顯示的更新時間，取用到的資料裡最舊的一份
    const etaAt = Math.min(
      ...[...etaByCity.values()].filter((eta) => eta !== null).map((eta) => eta.at),
    )
    const routesByCity = new Map(networks.map(({ city, network }) => [city, network.routes]))
    const stops = nearest.map((place) => {
      const routes = place.stops.flatMap(({ city, id }) => {
        const eta = etaByCity.get(city)
        if (!eta) return []
        // 扣掉抓取後經過的時間
        const elapsed = Math.round((Date.now() - eta.at) / 1000)
        return (eta.byStop.get(id) ?? []).map((bus) => ({
          ...routeLabel(bus, routesByCity.get(city)),
          ...(bus.status ? { status: bus.status } : { seconds: bus.seconds - elapsed }),
        }))
      })

      // 在路上的班次照到站時間排；略過已經離站的
      const running = routes
        .filter((bus) => bus.seconds >= 0)
        .sort((a, b) => a.seconds - b.seconds)
        .map((bus) => ({ ...bus, eta: etaText(bus.seconds) }))
      // 沒有班次的路線（尚未發車、末班已過等）排在後面，補滿剩下的位置
      const idle = routes
        .filter((bus) => bus.status)
        .sort((a, b) => a.status.order - b.status.order || a.route.localeCompare(b.route, 'zh-TW'))
        .map(({ status, ...bus }) => ({ ...bus, status: status.text, eta: status.text }))

      return {
        name: place.name,
        address: place.address,
        lat: place.lat,
        lng: place.lng,
        distance: place.distance,
        count: running.length,
        buses: [...running, ...idle].slice(0, SHOW_BUSES),
      }
    })

    await event.reply({
      type: 'flex',
      altText: altText(`附近公車：${summary(stops)}`),
      contents: {
        type: 'carousel',
        contents: stops.map((value) => templateBus(value, { latitude, longitude, etaAt })),
      },
    })
  } catch (error) {
    console.error(error)
  }
}
