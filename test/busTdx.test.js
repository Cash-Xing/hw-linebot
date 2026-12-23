// 公車查詢用到交通部 TDX 的流程：雙北以外的市區公車、公路客運併進同一張卡片、指定路線、直接查路線、
// 雙北的開放資料抓不到時改查 TDX、額度用完
// TDX 的回應是假的（測試設定假的金鑰）；臺北市的公車開放資料一律抓不到，新北市的站牌抓得到、到站時間抓不到
import { beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allText,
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
import { parseRefresh } from '../utils/refresh.js'

const TDX_CREDIT = '資料來源：交通部 TDX 平臺'
const TAICHUNG = { latitude: 24.137, longitude: 120.6869, city: 'Taichung' }
const KAOHSIUNG = { latitude: 22.6273, longitude: 120.3014, city: 'Kaohsiung' }
const near = (north, east) => offset(north, east, TAICHUNG)

// TDX 的站位：同一個站（StationID）的各個站位合併成一張卡片
const tdxStop = (uid, name, position, station, sequence = 1) => ({
  StopUID: uid,
  StopName: { Zh_tw: name },
  StopPosition: { PositionLat: position.lat, PositionLon: position.lng },
  StopAddress: `${name}旁`,
  StationID: station,
  StopSequence: sequence,
})
const tdxRoute = (uid, name, departure, destination) => ({
  RouteUID: uid,
  RouteName: { Zh_tw: name },
  DepartureStopNameZh: departure,
  DestinationStopNameZh: destination,
})
// 到站時間：StopStatus 0 是正常（EstimateTime 是秒數）、1 尚未發車、3 末班車已過
const arrival = (stop, route, name, direction, estimate, status = 0) => ({
  StopUID: stop.StopUID,
  StopName: stop.StopName,
  StopSequence: stop.StopSequence,
  RouteUID: route,
  RouteName: { Zh_tw: name },
  SubRouteUID: `${route}0`,
  Direction: direction,
  ...(status === 0 ? { EstimateTime: estimate } : {}),
  StopStatus: status,
})

// 臺中市：臺中車站的 ST1 有兩個站位（300、35），旁邊 30 公尺另一個同名的站（18）也併進來；
// 對面 160 公尺的 ST2 自成一張；第一廣場末班已過；朝馬在 1.2 公里外；300 往北還有中友百貨、5 公里外的終點
const S = {
  st1a: tdxStop('TXG1', '臺中車站', near(100), 'ST1', 2),
  st1b: tdxStop('TXG2', '臺中車站', near(110), 'ST1'),
  st4: tdxStop('TXG5', '臺中車站', near(130), 'ST4'),
  st2: tdxStop('TXG3', '臺中車站', near(-60), 'ST2', 2),
  square: tdxStop('TXG4', '第一廣場', near(500), 'ST3'),
  chaoma: tdxStop('TXG7', '朝馬', near(0, 1200), 'ST5'),
  start: tdxStop('TXG8', '靜宜大學', near(-5000), 'ST6', 1),
  zhongyou: tdxStop('TXG6', '中友百貨', near(2500), 'ST7', 3),
  end: tdxStop('TXG9', '新民高中', near(5000), 'ST8', 4),
  // 300 返程：新民高中 → 中友百貨 → 臺中車站（ST2）→ 靜宜大學
  endBack: tdxStop('TXG10', '新民高中', near(5000), 'ST8', 1),
  zhongyouBack: tdxStop('TXG11', '中友百貨', near(2500, 30), 'ST7', 2),
  startBack: tdxStop('TXG12', '靜宜大學', near(-5000), 'ST6', 4),
}
const TAICHUNG_STOPS = Object.values(S)
const TAICHUNG_ROUTES = [
  tdxRoute('TXG300', '300', '靜宜大學', '新民高中'),
  tdxRoute('TXG35', '35', '干城', '舊社'),
  tdxRoute('TXG18', '18', '臺中車站', '中興大學'),
  tdxRoute('TXG160', '160', '朝馬', '豐原'),
]
const TAICHUNG_ETA = [
  arrival(S.start, 'TXG300', '300', 0, 60),
  arrival(S.st1a, 'TXG300', '300', 0, 120),
  arrival(S.zhongyou, 'TXG300', '300', 0, 900),
  arrival(S.end, 'TXG300', '300', 0, 1500),
  arrival(S.endBack, 'TXG300', '300', 1, 30),
  arrival(S.zhongyouBack, 'TXG300', '300', 1, 100),
  arrival(S.st2, 'TXG300', '300', 1, 300),
  arrival(S.startBack, 'TXG300', '300', 1, 1200),
  arrival(S.st1b, 'TXG35', '35', 0, 420),
  arrival(S.st4, 'TXG18', '18', 1, null, 1),
  arrival(S.square, 'TXG35', '35', 1, null, 3),
  arrival(S.chaoma, 'TXG160', '160', 0, 180),
]
// 300 經過的站位（StopOfRoute）
const ROUTE_300 = [
  { RouteUID: 'TXG300', Direction: 0, Stops: [S.start, S.st1a, S.zhongyou, S.end] },
  { RouteUID: 'TXG300', Direction: 1, Stops: [S.endBack, S.zhongyouBack, S.st2, S.startBack] },
]

// 公路客運：朝馬站和市區公車的朝馬同名、相距約 20 公尺
const intercityStop = tdxStop('THB1', '朝馬', near(20, 1200), 'IC1')
const INTERCITY_ROUTES = [tdxRoute('THB1619', '1619', '臺中', '臺北')]
const INTERCITY_ETA = [arrival(intercityStop, 'THB1619', '1619', 0, 600)]

// 雙北：臺北市的開放資料抓不到，改用 TDX 的臺北市資料（StationID 就是開放資料的實體站牌編號）
// 新北市的北門站牌（實體站牌 L5）抓得到，臺北市 TDX 的北門站位也是 L5，要併成同一張卡片
const NTPC_ROUTES = [{ id: '20001', namezh: '藍1', departurezh: '板橋', destinationzh: '北門' }]
const north = offset(300, 300)
const west = offset(0, -500)
const NTPC_STOPS = [
  {
    id: '20011',
    stoplocationid: 'L5',
    namezh: '北門',
    address: '新北市北門旁',
    latitude: north.lat,
    longitude: north.lng,
    routeid: '20001',
    goback: '0',
    seqno: '1',
  },
  // 新埔：只有新北市的站牌（沒有臺北市 TDX 的站位併進來），到站時間改查 TDX 時，卡片也要標示資料來源
  {
    id: '20012',
    stoplocationid: 'L6',
    namezh: '新埔',
    address: '新北市新埔旁',
    latitude: west.lat,
    longitude: west.lng,
    routeid: '20001',
    goback: '0',
    seqno: '2',
  },
]
const taipeiStation = tdxStop('TPE3072', '台北車站(忠孝)', offset(100), 'L1')
const taipeiNorth = tdxStop('TPE30011', '北門', offset(305, 300), 'L5')
const TAIPEI_TDX_ROUTES = [tdxRoute('TPE10001', '307', '板橋', '撫遠街')]
const TAIPEI_TDX_ETA = [
  arrival(taipeiStation, 'TPE10001', '307', 0, 180),
  arrival(taipeiNorth, 'TPE10001', '307', 0, 240),
]
// 新北市的到站時間抓不到時，改查 TDX 的新北市資料（站位、路線編號前面多了 NWT）
const NTPC_TDX_ETA = [
  arrival(tdxStop('NWT20011', '北門', north), 'NWT20001', '藍1', 0, 360),
  arrival(tdxStop('NWT20012', '新埔', west), 'NWT20001', '藍1', 0, 480),
]

// 到站時間：依查詢條件回傳（站位、路線名稱，或路線編號與方向），和 TDX 一樣
const etaOf = (records) => (options) => {
  const filter = options.params.$filter
  const [id] = quotedIds(options)
  if (filter.startsWith('RouteName')) return records.filter((r) => r.RouteName.Zh_tw === id)
  if (filter.startsWith('RouteUID')) {
    const direction = /Direction eq (\d)/.exec(filter)
    return records.filter((r) => {
      return r.RouteUID === id && (!direction || r.Direction === Number(direction[1]))
    })
  }
  const ids = quotedIds(options)
  return records.filter((r) => ids.includes(r.StopUID))
}

const requests = fakeApis({
  ...useTdx(),
  'GetRoute.gz': offline,
  'GetStop.gz': offline,
  'GetEstimateTime.gz': offline,
  '0ee4e6bf-cee6-4ec8-8fe1-71f544015127': ntpcPages(NTPC_ROUTES),
  '34b402a8-53d9-483d-9406-24a682c2d6dc': ntpcPages(NTPC_STOPS),
  '07f7ccb3-ed00-43c4-966d-08e9dab24e95': offline,
  '/Stop/City/Taichung': () => TAICHUNG_STOPS,
  '/Route/City/Taichung': () => TAICHUNG_ROUTES,
  '/EstimatedTimeOfArrival/City/Taichung': etaOf(TAICHUNG_ETA),
  '/StopOfRoute/City/Taichung': (options) => {
    return quotedIds(options)[0] === '300' ? ROUTE_300 : []
  },
  '/Stop/InterCity': () => [intercityStop],
  '/Route/InterCity': () => INTERCITY_ROUTES,
  '/EstimatedTimeOfArrival/InterCity': etaOf(INTERCITY_ETA),
  '/Stop/City/Taipei': () => [taipeiStation, taipeiNorth],
  '/Route/City/Taipei': () => TAIPEI_TDX_ROUTES,
  '/EstimatedTimeOfArrival/City/Taipei': etaOf(TAIPEI_TDX_ETA),
  '/EstimatedTimeOfArrival/City/NewTaipei': etaOf(NTPC_TDX_ETA),
  '/Stop/City/Kaohsiung': () => {
    throw httpError(403)
  },
})
// 抓不到資料、TDX 用量的紀錄不印出來
for (const method of ['log', 'warn', 'error']) mock.method(console, method, () => {})
const { default: commandBus } = await import('../commands/bus.js')
const { commandLine } = await import('../commands/route.js')
const { sourceStatus } = await import('../utils/sourceStatus.js')
const { tdxStatus } = await import('../utils/tdx.js')

// TDX 每分鐘只能呼叫 5 次：每個測試都從新的一分鐘開始
beforeEach(skipMinute)

const run = async (command, query) => {
  const event = fakeEvent()
  await command(event, query)
  assert.equal(event.replies.length, 1, '只回覆一次')
  return event.replies[0]
}
// 卡片裡所有的按鈕
const cardButtons = (node) => {
  if (!node || typeof node !== 'object') return []
  return [
    ...(node.type === 'button' ? [node.action] : []),
    ...Object.values(node).flatMap(cardButtons),
  ]
}
const tdxCalls = (path) => requests.filter((url) => url.includes(path)).length

// 在朝馬旁邊查（離臺中車站 1 公里以上）
const ATCHAOMA = (() => {
  const at = near(0, 1150)
  return { ...TAICHUNG, latitude: at.lat, longitude: at.lng }
})()

// 放在最前面：伺服器剛啟動，什麼都還沒快取
// 要抓 6 次（市區公車與公路客運的站牌、到站時間、路線清單），超過每分鐘 5 次，最後一次（公路客運的路線清單）會略過
test('伺服器剛啟動、TDX 名額不夠時：公路客運的班次照樣顯示，只是少了往哪裡', async () => {
  const reply = await run(commandBus, ATCHAOMA)
  assert.deepEqual(cardNames(reply, ['臺中車站', '朝馬']), ['朝馬'])
  const text = allText(cardsOf(reply)[0])
  assert.match(text, /160[\s\S]*往 豐原[\s\S]*3 分[\s\S]*1619[\s\S]*10 分/)
  assert.doesNotMatch(text, /往 臺北/)
})

test('公路客運的站牌和市區公車同名又很近：併進同一張卡片', async () => {
  const reply = await run(commandBus, ATCHAOMA)
  assert.deepEqual(cardNames(reply, ['臺中車站', '朝馬']), ['朝馬'])
  // 這次抓得到路線清單，有往哪裡
  assert.match(
    allText(cardsOf(reply)[0]),
    /160[\s\S]*往 豐原[\s\S]*3 分[\s\S]*1619[\s\S]*往 臺北[\s\S]*10 分/,
  )
})

test('臺中市：查 TDX 的站牌與到站時間，同一站的站位併成一張卡片', async () => {
  const reply = await run(commandBus, TAICHUNG)
  assert.deepEqual(cardNames(reply, ['臺中車站', '第一廣場', '朝馬']), [
    '臺中車站',
    '臺中車站',
    '第一廣場',
  ])
  const [opposite, station, square] = cardsOf(reply)
  // 對面的站牌比較近，排在前面；往哪裡用路線資料的起訖站
  assert.match(allText(opposite), /300[\s\S]*往 靜宜大學[\s\S]*5 分/)
  // 同一站（ST1）的兩個站位，加上 30 公尺外同名的站（ST4）
  assert.match(
    allText(station),
    /300[\s\S]*往 新民高中[\s\S]*2 分[\s\S]*35[\s\S]*往 舊社[\s\S]*7 分/,
  )
  // 卡片只列 2 筆，第三條路線按「看全部 3 條路線」才看得到
  const allRoutes = cardButtons(station).find((action) => action.label === '看全部 3 條路線')
  const [, whole] = await run(commandBus, parseRefresh(allRoutes.data).location)
  assert.match(allText(cardsOf(whole)[0]), /300[\s\S]*35[\s\S]*18[\s\S]*往 臺中車站[\s\S]*尚未發車/)
  // 返程往起點站
  assert.match(allText(square), /35[\s\S]*往 干城[\s\S]*末班已過/)
  assert.ok(allText(station).includes(TDX_CREDIT))
  assert.match(reply.altText, /^附近公車：臺中車站：300 5 分鐘；臺中車站：300 2 分鐘、35 7 分鐘；/)
})

test('臺中市指定路線：只列出經過的站牌，是市區公車就不查公路客運', async () => {
  const intercityBefore = tdxCalls('/InterCity')
  const reply = await run(commandBus, { ...TAICHUNG, route: '300' })
  const [note, cards] = reply
  assert.equal(note, '只列出附近 3 公里內經過 300 的站牌')
  assert.deepEqual(cardNames(cards, ['臺中車站', '中友百貨', '靜宜大學', '新民高中']), [
    '臺中車站',
    '臺中車站',
    '中友百貨',
  ])
  assert.doesNotMatch(allText(cardsOf(cards)[1]), /35 往/)
  assert.equal(tdxCalls('/InterCity'), intercityBefore, '沒有查公路客運')
})

test('臺中市直接查路線：兩個方向各一張路線詳細', async () => {
  const reply = await run(commandLine, { ...TAICHUNG, route: '300' })
  const cards = cardsOf(reply)
  assert.equal(cards.length, 2)
  // 最近的是對面返程的站，排在前面；各自依站序列出經過的站
  const [back, go] = cards.map(allText)
  assert.match(back, /^\n300 往 靜宜大學[\s\S]*新民高中[\s\S]*中友百貨[\s\S]*臺中車站（你在這站）/)
  assert.match(go, /^\n300 往 新民高中[\s\S]*靜宜大學[\s\S]*臺中車站（你在這站）[\s\S]*中友百貨/)
  assert.ok(back.includes(TDX_CREDIT))
})

test('雙北的開放資料抓不到：站牌與到站時間改查 TDX，同一個實體站牌併成一張卡片', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei' })
  // 沒有說「部分公車資料暫時無法取得」，直接回覆卡片
  assert.equal(reply.type, 'flex')
  // 新埔的卡片上有「往 北門」，先比對新埔
  const names = ['台北車站(忠孝)', '新埔', '北門']
  assert.deepEqual(cardNames(reply, names), ['台北車站(忠孝)', '北門', '新埔'])
  const [station, gate, west] = cardsOf(reply)
  assert.match(allText(station), /307[\s\S]*往 撫遠街[\s\S]*3 分/)
  // 北門：臺北市（TDX）的 307 和新北市的藍1（到站時間也改查 TDX）在同一張卡片
  assert.match(allText(gate), /307[\s\S]*4 分[\s\S]*藍1[\s\S]*往 北門[\s\S]*6 分/)
  assert.ok(allText(gate).includes(TDX_CREDIT))
  // 新埔：新北市的站牌，到站時間改查 TDX
  assert.match(allText(west), /藍1[\s\S]*往 北門[\s\S]*8 分/)
  assert.ok(allText(west).includes(TDX_CREDIT))
})

// 放在最後：收到 403 後 1 小時內都不再呼叫 TDX
test('TDX 回應 403：說明本月額度可能用完', async () => {
  const reply = await run(commandBus, KAOHSIUNG)
  assert.equal(reply, '高雄市的公車資料暫時查不到（本月的免費額度可能已用完），請稍後再試')
  // GET /health：記下 403 的原因，暫停呼叫 1 小時
  // （同時查的公路客運成功了，所以最近一次的狀態可能是正常；暫停的時間看 pausedUntil）
  const status = sourceStatus()['交通部 TDX']
  assert.ok(status.lastSuccess)
  assert.equal(status.lastError.message, 'TDX 暫時無法使用（403）')
  assert.equal(tdxStatus().configured, true)
  assert.match(tdxStatus().pausedUntil, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.ok(tdxStatus().calls > 0)
})
