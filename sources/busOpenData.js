// 雙北（臺北市、新北市）的公車開放資料：站牌（站位）、路線、預估到站時間
// 站牌與路線一天更新一次（在背景更新）；到站時間快取 30 秒，新北市的資料更新中時會等資料完整
import { gunzipSync } from 'node:zlib'
import { cached } from '../utils/cached.js'
import {
  getData,
  isConnectionError,
  REALTIME_TIMEOUT_MS,
  STATIC_TIMEOUT_MS,
} from '../utils/http.js'
import { fetchNtpc } from './ntpc.js'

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

// 新北市的公車資料有好幾萬筆，一次平行抓 8 頁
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
// 內容超過這麼久完全沒變，當作資料來源停止更新（平常新北市約 2 分鐘、臺北市幾秒就會變）
// 有剩餘秒數的班次太少時（例如深夜）不判斷：都是「末班已過」的話，內容本來就不會變
const ETA_FROZEN_MS = 10 * 60 * 1000
const ETA_FROZEN_MIN_RUNNING = 0.01
// 抓取失敗後，這段時間內不再重抓（直接沿用舊資料或改用備援），資料來源連不上時查詢不用每次都等逾時
const STOPS_RETRY_MS = 60 * 1000
const ETA_RETRY_MS_AFTER_FAIL = 30 * 1000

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
export const cities = [
  {
    name: '新北市',
    // 路線詳細按鈕裡用來分辨城市
    key: 'ntpc',
    tdx: 'NewTaipei',
    prefix: 'NWT',
    fetchStops: async () => {
      const [stops, routes] = await Promise.all([
        fetchNtpc(NTPC_STOPS_URL, {
          map: (stop) => ({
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
          timeout: STATIC_TIMEOUT_MS,
          parallel: PARALLEL_PAGES,
        }),
        fetchNtpc(NTPC_ROUTES_URL, {
          map: (route) => ({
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
          timeout: STATIC_TIMEOUT_MS,
          parallel: PARALLEL_PAGES,
        }),
      ])
      return { stops, routes }
    },
    fetchEta: () => {
      return fetchNtpc(NTPC_ETA_URL, {
        map: (record) => ({
          stopId: String(record.stopid),
          routeId: String(record.routeid),
          goBack: String(record.goback),
          estimate: String(record.estimatetime),
        }),
        timeout: REALTIME_TIMEOUT_MS,
        parallel: PARALLEL_PAGES,
      })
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
export const STATUSES = {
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

// 兩份到站資料（groupEta 的結果）是不是完全一樣
const sameEta = (a, b) => {
  if (a.size !== b.size) return false
  for (const [stopId, buses] of a) {
    const others = b.get(stopId)
    if (others?.length !== buses.length) return false
    const same = buses.every((bus, i) => {
      const other = others[i]
      return (
        bus.routeId === other.routeId &&
        bus.goBack === other.goBack &&
        bus.seconds === other.seconds &&
        bus.status === other.status
      )
    })
    if (!same) return false
  }
  return true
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

  // 最近一份完整的到站資料 { at, fetchedAt, byStop }
  // at 是第一次看到這份內容的時間，剩餘秒數從這時開始倒數；fetchedAt 是最近一次抓取的時間
  // 新北市約 2 分鐘才更新一次秒數，中間重抓會拿到一模一樣的內容：從抓取時間倒數的話，
  // 「10 分」會一直停在 10 分，到站時間最多晚報約 2 分鐘
  let lastEta = null
  const keepEta = (records, fetchedAt) => {
    const byStop = groupEta(records)
    let at = lastEta && sameEta(lastEta.byStop, byStop) ? lastEta.at : fetchedAt
    if (fetchedAt - at >= ETA_FROZEN_MS) {
      const running = records.filter((record) => /^\d+$/.test(record.estimate)).length
      if (running > records.length * ETA_FROZEN_MIN_RUNNING) {
        throw new Error(`${city.name}公車到站資料超過 ${ETA_FROZEN_MS / 60000} 分鐘沒有更新`)
      }
      at = fetchedAt
    }
    lastEta = { at, fetchedAt, byStop }
    return lastEta
  }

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
            if (lastEta && Date.now() - lastEta.fetchedAt < ETA_REUSE_MS) return lastEta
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

        if (isComplete) return keepEta(records, at)
        if (lastEta && Date.now() - lastEta.fetchedAt < ETA_REUSE_MS) return lastEta
        if (Date.now() + ETA_RETRY_MS > deadline) throw new Error(`${city.name}公車到站資料更新中`)

        previousCount = count
        await sleep(ETA_RETRY_MS)
      }
    },
    ETA_CACHE_MS,
    { retryMs: ETA_RETRY_MS_AFTER_FAIL, label: `${city.name}公車到站資料` },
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
export const mergePlaces = (networks) => {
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

// 路線詳細用：從站位資料整理出每條路線依序經過的站位；第一次用到時才整理，跟著站牌資料一起快取
export const routeStops = (network, routeId, goBack) => {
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
