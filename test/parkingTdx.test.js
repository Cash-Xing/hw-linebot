// 停車場查詢用到交通部 TDX 的流程：雙北以外的縣市、雙北的開放資料抓不到時改查 TDX、路邊停車格、額度用完
// TDX 的回應是假的（測試設定假的金鑰）；臺北市的停車場開放資料一律抓不到，新北市的抓得到但附近沒有停車場
import { beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allText,
  buttonsOf,
  cardNames,
  cardsOf,
  CENTER,
  fakeApis,
  fakeEvent,
  httpError,
  ntpcPages,
  offline,
  offset,
  quotedIds,
  skipMinute,
  useTdx,
} from './helpers/fakeApis.js'

const TDX_CREDIT = '資料來源：交通部 TDX 平臺'
const TAICHUNG = { latitude: 24.137, longitude: 120.6869, city: 'Taichung' }
const KAOHSIUNG = { latitude: 22.6273, longitude: 120.3014, city: 'Kaohsiung' }
const TAINAN = { latitude: 22.9971, longitude: 120.2127, city: 'Tainan' }

// TDX 停車場的格式
const carPark = (id, name, position) => ({
  CarParkID: id,
  CarParkName: { Zh_tw: name },
  CarParkPosition: { PositionLat: position.lat, PositionLon: position.lng },
  Address: `${name}旁`,
  FareDescription: '小型車每小時40元',
})
// 車位：[車種, 總數, 剩餘]，車種 1 是汽車、2 是機車
const availabilities = (list) => {
  return list.map(([SpaceType, NumberOfSpaces, AvailableSpaces]) => ({
    SpaceType,
    NumberOfSpaces,
    AvailableSpaces,
  }))
}
const spaces = (id, ...list) => ({ CarParkID: id, Availabilities: availabilities(list) })

// 臺中市：Lalaport 的名稱要整理、臺中車站已滿、綠川是機車停車場、公園只有機車位、精武沒有即時車位、遠方在 5 公里外
const near = (north, east) => offset(north, east, TAICHUNG)
const TAICHUNG_PARKS = [
  carPark('TC1', '東區-民營-Lalaport(南館)P', near(200)),
  carPark('TC2', '臺中車站停車場', near(100)),
  carPark('TC3', '綠川機車停車場', near(150)),
  carPark('TC4', '公園停車場', near(300)),
  carPark('TC5', '精武停車場', near(0, 600)),
  carPark('TC6', '遠方停車場', near(5000)),
]
const TAICHUNG_SPACES = [
  spaces('TC1', [1, 500, 120]),
  spaces('TC2', [1, 50, 0]),
  spaces('TC4', [1, 0, 0], [2, 80, 20]),
  spaces('TC6', [1, 300, 300]),
]
// 臺北市（臺北市的開放資料抓不到時用）
const TAIPEI_PARKS = [carPark('TP1', '府前停車場', offset(150))]
const TAIPEI_SPACES = [spaces('TP1', [1, 60, 12])]

// 臺中市的路邊停車路段：民族路有空位、自由路只有機車格、公園路沒有即時車位
const segment = (id, name, position, start, end) => ({
  ParkingSegmentID: id,
  ParkingSegmentName: { Zh_tw: name },
  RoadSection: { Start: start, End: end },
  ParkingSegmentPosition: { PositionLat: position.lat, PositionLon: position.lng },
  FareDescription: '每小時20元',
})
const SEGMENTS = [
  segment('S1', '民族路', near(100), '民族路', '康樂街'),
  segment('S2', '自由路', near(300), '自由路', '中山路'),
  segment('S3', '公園路', near(500), '公園路', '精武路'),
]
const SEGMENT_SPACES = [
  { ParkingSegmentID: 'S1', Availabilities: availabilities([[1, 10, 3]]) },
  { ParkingSegmentID: 'S2', Availabilities: availabilities([[2, 30, 5]]) },
]

// 只回傳查詢條件裡的那幾座停車場（和 TDX 一樣）；記下查詢的選項，檢查有沒有帶權杖與範圍條件
const asked = {}
const only = (key, rows, idField) => (options) => {
  asked[key] = options
  const ids = quotedIds(options)
  return rows.filter((row) => ids.includes(row[idField]))
}

const requests = fakeApis({
  ...useTdx(),
  TCMSV_alldesc: offline,
  TCMSV_allavailable: offline,
  'b1464ef0-9c7c-4a6f-abf7-6bdf32847e68': ntpcPages([]),
  'e09b35a5-a738-48cc-b0f5-570b67ad9c78': ntpcPages([]),
  '/CarPark/City/Taichung': (options) => {
    asked.places = options
    return { CarParks: TAICHUNG_PARKS }
  },
  '/ParkingAvailability/City/Taichung': (options) => ({
    ParkingAvailabilities: only('spaces', TAICHUNG_SPACES, 'CarParkID')(options),
  }),
  '/CarPark/City/Taipei': () => ({ CarParks: TAIPEI_PARKS }),
  '/ParkingAvailability/City/Taipei': () => ({ ParkingAvailabilities: TAIPEI_SPACES }),
  '/ParkingSegment/City/Taichung': () => ({ ParkingSegments: SEGMENTS }),
  '/ParkingSegmentAvailability/City/Taichung': (options) => ({
    CurbParkingSegmentAvailabilities: only('segments', SEGMENT_SPACES, 'ParkingSegmentID')(options),
  }),
  '/CarPark/City/Kaohsiung': () => {
    throw httpError(403)
  },
  '/CarPark/City/Tainan': () => ({ CarParks: [] }),
})
// 抓不到資料、TDX 用量的紀錄不印出來
for (const method of ['log', 'warn', 'error']) mock.method(console, method, () => {})
const { default: commandParking } = await import('../commands/parking.js')
const { default: commandStreet } = await import('../commands/street.js')

// TDX 每分鐘只能呼叫 5 次：每個測試都從新的一分鐘開始
beforeEach(skipMinute)

const run = async (command, query) => {
  const event = fakeEvent()
  await command(event, query)
  assert.equal(event.replies.length, 1, '只回覆一次')
  return event.replies[0]
}

const NAMES = [
  'Lalaport(南館)停車場',
  '臺中車站停車場',
  '綠川機車停車場',
  '公園停車場',
  '精武停車場',
  '遠方停車場',
]

test('臺中市：查 TDX 的停車場，整理名稱，略過機車停車場，已滿的排最後', async () => {
  const reply = await run(commandParking, TAICHUNG)
  assert.deepEqual(cardNames(reply, NAMES), [
    'Lalaport(南館)停車場',
    '精武停車場',
    '臺中車站停車場',
  ])
  assert.match(reply.altText, /^附近汽車停車場：Lalaport\(南館\)停車場（[^）]+）剩 120 格/)
  const [lalaport, jingwu] = cardsOf(reply)
  assert.match(allText(jingwu), /無即時資料/)
  // TDX 的資料要標示來源
  assert.ok(allText(lalaport).includes(TDX_CREDIT))
  // 臺中市有路邊停車格的資料；沒有機車停車場的資料，不放機車的按鈕
  assert.deepEqual(buttonsOf(reply), [
    '最便宜',
    '只看有空位',
    '有充電樁',
    '估算停車費',
    '路邊停車格',
  ])
})

test('臺中市：TDX 的查詢帶權杖與範圍條件，只查附近停車場的車位', () => {
  const { params, headers } = asked.places
  assert.equal(headers.Authorization, 'Bearer test-token')
  assert.equal(params.$format, 'JSON')
  assert.match(params.$filter, /^CarParkPosition\/PositionLat ge [\d.]+ and /)
  // 照距離排的附近停車場（機車停車場與 3 公里外的不查）
  assert.deepEqual(quotedIds(asked.spaces), ['TC2', 'TC1', 'TC4', 'TC5'])
})

test('臺北市的開放資料抓不到：改查 TDX 的停車場，不說「部分資料無法取得」', async () => {
  const reply = await run(commandParking, { ...CENTER, city: 'Taipei' })
  assert.equal(reply.type, 'flex')
  assert.deepEqual(cardNames(reply, ['府前停車場']), ['府前停車場'])
  assert.match(reply.altText, /府前停車場（[^）]+）剩 12 格/)
  assert.ok(allText(cardsOf(reply)[0]).includes(TDX_CREDIT))
})

test('路邊停車格：列出附近路段，略過只有機車格的路段', async () => {
  const reply = await run(commandStreet, TAICHUNG)
  assert.deepEqual(cardNames(reply, ['民族路', '自由路', '公園路']), ['民族路', '公園路'])
  assert.match(reply.altText, /^附近路邊停車格：民族路（[^）]+）剩 3 格/)
  const [minzu, park] = cardsOf(reply)
  assert.match(allText(minzu), /民族路～康樂街/)
  assert.match(allText(park), /無即時資料/)
  assert.deepEqual(buttonsOf(reply), ['汽車停車場'])
})

// 放在最後：收到 403 後 1 小時內都不再呼叫 TDX
test('TDX 回應 403：說明本月額度可能用完，接下來暫停呼叫 TDX', async () => {
  const reply = await run(commandParking, KAOHSIUNG)
  assert.equal(reply, '高雄市的停車場資料暫時查不到（本月的免費額度可能已用完），請稍後再試')
  const next = await run(commandParking, TAINAN)
  assert.equal(next, '臺南市的停車場資料暫時查不到（本月的免費額度可能已用完），請稍後再試')
  assert.ok(!requests.some((url) => url.includes('/City/Tainan')), '暫停期間沒有呼叫 TDX')
})
