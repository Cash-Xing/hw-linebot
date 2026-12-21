import { distance } from '../utils/distance.js'
import { altText, formatDistance } from '../utils/format.js'
import { quickReplyItem, refreshAction } from '../utils/refresh.js'
import templateParking, { parkingStatus } from '../templates/parking.js'
import {
  anyOfFilter,
  boundsFilter,
  cellBounds,
  cityName,
  createCache,
  hasTdxKey,
  tdxGet,
  tdxUnavailableText,
} from '../utils/tdx.js'

// 路邊停車格：交通部 TDX 的路邊停車路段（每次查詢約 2 次呼叫：附近路段、這些路段的剩餘車位）
// 只有使用者按「路邊停車格」時才查，雙北也用 TDX 的資料
const NEARBY_KM = 1
const SHOW_SEGMENTS = 5
// 只查最近的這幾段路的剩餘車位
const SPACES_LIMIT = 20
const SEGMENTS_CACHE_MS = 24 * 60 * 60 * 1000
const SPACES_CACHE_MS = 60 * 1000

// TDX 有路邊停車路段資料的縣市；其中有即時剩餘車位的縣市
const SEGMENT_CITIES = [
  'Taipei',
  'NewTaipei',
  'Taoyuan',
  'Taichung',
  'Tainan',
  'Kaohsiung',
  'HsinchuCounty',
  'ChanghuaCounty',
  'PingtungCounty',
  'HualienCounty',
  'PenghuCounty',
]
const SPACES_CITIES = [
  'Taipei',
  'NewTaipei',
  'Taoyuan',
  'Taichung',
  'Tainan',
  'Kaohsiung',
  'ChanghuaCounty',
  'PingtungCounty',
  'HualienCounty',
]

export const hasStreetData = (city) => hasTdxKey() && SEGMENT_CITIES.includes(city)

const segmentsCache = createCache(SEGMENTS_CACHE_MS)
const spacesCache = createCache(SPACES_CACHE_MS, 5000)

const loadSegments = async (city, location) => {
  const bounds = cellBounds(location, NEARBY_KM)
  const key = `${city}:${bounds.key}`
  const saved = segmentsCache.get(key)
  if (saved) return saved

  const data = await tdxGet(
    `/v1/Parking/OnStreet/ParkingSegment/City/${city}`,
    {
      $filter: boundsFilter('ParkingSegmentPosition', bounds),
      $select:
        'ParkingSegmentID,ParkingSegmentName,RoadSection,ParkingSegmentPosition,FareDescription,HasChargingPoint',
    },
    { priority: 'extra' },
  )
  const segments = (data.ParkingSegments ?? [])
    .filter((value) => value.ParkingSegmentPosition?.PositionLat && value.ParkingSegmentName?.Zh_tw)
    .map((value) => {
      const { Start: start, End: end } = value.RoadSection ?? {}
      return {
        id: value.ParkingSegmentID,
        name: value.ParkingSegmentName.Zh_tw,
        // 路段的起訖，例如「民族路～康樂街」
        address: start && end ? `${start}～${end}` : (start ?? end ?? ''),
        payment: value.FareDescription ?? '',
        totalCar: null,
        hours: '',
        charging: value.HasChargingPoint === 1,
        lat: value.ParkingSegmentPosition.PositionLat,
        lng: value.ParkingSegmentPosition.PositionLon,
        source: 'tdx',
      }
    })
  segmentsCache.set(key, segments)
  return segments
}

// 補上汽車位（SpaceType 1）的剩餘車位；-1 代表未知或非營業時段
const addSpaces = async (city, segments) => {
  if (!SPACES_CITIES.includes(city)) return segments
  const missing = segments.filter((segment) => spacesCache.get(segment.id) === undefined)
  if (missing.length > 0) {
    const data = await tdxGet(
      `/v1/Parking/OnStreet/ParkingSegmentAvailability/City/${city}`,
      {
        $filter: anyOfFilter(
          'ParkingSegmentID',
          missing.map((segment) => segment.id),
        ),
        $select: 'ParkingSegmentID,Availabilities',
      },
      { priority: 'extra' },
    )
    const at = Date.now()
    const byId = new Map(
      (data.CurbParkingSegmentAvailabilities ?? []).map((value) => [value.ParkingSegmentID, value]),
    )
    for (const segment of missing) {
      const spaces = byId.get(segment.id)?.Availabilities
      const car = spaces?.find((space) => space.SpaceType === 1)
      spacesCache.set(
        segment.id,
        spaces
          ? {
              at,
              // 有資料但沒有汽車位，是機車或其他車種專用的路段
              totalCar: car?.NumberOfSpaces ?? 0,
              availableCar: car && car.AvailableSpaces >= 0 ? car.AvailableSpaces : null,
            }
          : { at: null },
      )
    }
  }
  return segments.map((segment) => {
    const spaces = spacesCache.get(segment.id)
    if (!spaces?.at) return segment
    return {
      ...segment,
      totalCar: spaces.totalCar,
      availableCar: spaces.availableCar,
      spacesAt: spaces.at,
      noCar: spaces.totalCar === 0,
    }
  })
}

const isFull = (segment) => segment.availableCar !== null && Number(segment.availableCar) === 0

// 通知與聊天列表的預覽文字，例如「建國路（120 公尺）剩 3 格」
const summary = (segments) => {
  return segments
    .map((segment) => {
      const status = parkingStatus(segment.availableCar, segment.totalCar)
      const spaces =
        segment.availableCar === null || Number(segment.availableCar) === 0
          ? status.text
          : `剩 ${segment.availableCar} 格`
      return `${segment.name}（${formatDistance(segment.distance)}）${spaces}`
    })
    .join('、')
}

// 回到汽車停車場的按鈕
const backItems = (query) => [
  quickReplyItem(
    refreshAction(
      'parking',
      { ...query, radius: null, sort: null },
      '查詢附近汽車停車場',
      '汽車停車場',
    ),
  ),
]

// query 是 { latitude, longitude, city }
export default async (event, query) => {
  try {
    const { latitude, longitude, city } = query
    if (!hasStreetData(city)) {
      await event.reply(
        city
          ? `${cityName(city)}沒有提供路邊停車格的資料`
          : '無法判斷這個位置所在的縣市，查不到路邊停車格',
      )
      return
    }

    const nearby = (await loadSegments(city, query))
      .map((segment) => ({
        ...segment,
        availableCar: null,
        spacesAt: null,
        distance: distance(segment.lat, segment.lng, latitude, longitude, 'K'),
      }))
      .filter((segment) => segment.distance <= NEARBY_KM)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, SPACES_LIMIT)
    // 剩餘車位抓不到時，仍然列出路段（顯示「無即時資料」）
    const withSpaces = await addSpaces(city, nearby).catch((error) => {
      console.error(`${cityName(city)}路邊停車格即時車位抓取失敗`, error.message)
      return nearby
    })
    const nearest = withSpaces
      .filter((segment) => !segment.noCar)
      .sort((a, b) => isFull(a) - isFull(b) || a.distance - b.distance)
      .slice(0, SHOW_SEGMENTS)

    if (nearest.length === 0) {
      await event.reply({
        type: 'text',
        text: `附近 ${NEARBY_KM} 公里內查無路邊停車格`,
        quickReply: { items: backItems(query) },
      })
      return
    }

    await event.reply({
      type: 'flex',
      altText: altText(`附近路邊停車格：${summary(nearest)}`),
      contents: {
        type: 'carousel',
        contents: nearest.map((segment) => templateParking(segment, query, 'street')),
      },
      quickReply: { items: backItems(query) },
    })
  } catch (error) {
    console.error(`${cityName(query.city)}路邊停車格資料抓取失敗`, error.message)
    await event.reply(tdxUnavailableText('路邊停車格資料', error)).catch(() => {})
  }
}
