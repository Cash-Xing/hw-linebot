// 公車查詢的完整流程：附近站牌、指定路線、擴大範圍、看全部路線、直接查路線、路線詳細
// 資料是假的雙北開放資料（臺北市 gzip JSON、新北市分頁 JSON）
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allText,
  buttonsOf,
  cardNames,
  cardsOf,
  CENTER,
  fakeApis,
  fakeEvent,
  ntpcPages,
  offset,
  taipeiGzip,
} from './helpers/fakeApis.js'
import { parseRefresh } from '../utils/refresh.js'

// 臺北市：307（板橋 ⇄ 撫遠街）、299、紅25，以及停市政府（2 公里外）的 601～607
// 市政府有 7 條路線：卡片只列 2 筆，「看全部路線」全部列出
const CITY_HALL = [1, 2, 3, 4, 5, 6, 7]
const times = { goFirstBusTime: '0500', goLastBusTime: '2300' }
const TAIPEI_ROUTES = [
  { Id: '10001', nameZh: '307', departureZh: '板橋', destinationZh: '撫遠街', ...times },
  { Id: '10002', nameZh: '299', departureZh: '輔大', destinationZh: '永春高中', ...times },
  { Id: '10003', nameZh: '紅25', departureZh: '捷運劍潭站', destinationZh: '捷運劍潭站', ...times },
  ...CITY_HALL.map((n) => {
    return {
      Id: `1010${n}`,
      nameZh: `60${n}`,
      departureZh: '起站',
      destinationZh: '市政府',
      ...times,
    }
  }),
]
// 站位：同一個實體站牌（stopLocationId）的各條路線會合併成一張卡片
const stop = (id, name, position, locationId, routeId, goBack, seqNo) => ({
  Id: id,
  stopLocationId: locationId,
  nameZh: name,
  address: `臺北市${name}旁`,
  latitude: position.lat,
  longitude: position.lng,
  routeId,
  goBack,
  seqNo,
})
const TAIPEI_STOPS = [
  // 307 去程：板橋站（6 公里外）→ 台北車站(忠孝)（100 公尺）→ 善導寺（800 公尺）→ 撫遠街
  stop('3071', '板橋站', offset(-6000), 'L9', '10001', '0', 1),
  stop('3072', '台北車站(忠孝)', offset(100), 'L1', '10001', '0', 2),
  stop('3073', '善導寺', offset(0, 800), 'L4', '10001', '0', 3),
  stop('3074', '撫遠街', offset(0, 6000), 'L8', '10001', '0', 4),
  // 307 返程：對面的台北車站(忠孝)（120 公尺）
  stop('3075', '撫遠街', offset(0, 6000), 'L8', '10001', '1', 1),
  stop('3076', '台北車站(忠孝)', offset(-120), 'L2', '10001', '1', 2),
  stop('3077', '板橋站', offset(-6000), 'L9', '10001', '1', 3),
  // 299 也停台北車站(忠孝)（和 307 去程同一個站牌）；紅25 停中山堂（500 公尺）
  stop('2991', '台北車站(忠孝)', offset(100), 'L1', '10002', '0', 5),
  stop('2501', '中山堂', offset(500), 'L3', '10003', '0', 1),
  ...CITY_HALL.map((n) => stop(`60${n}1`, '市政府', offset(0, 2000), 'L7', `1010${n}`, '0', 1)),
]
// 到站時間（秒）；-1 尚未發車、-3 末班已過。每個站位都有一筆，資料才算完整
const eta = (StopID, RouteID, GoBack, EstimateTime) => ({ StopID, RouteID, GoBack, EstimateTime })
const TAIPEI_ETA = [
  eta('3071', '10001', '0', '30'),
  eta('3072', '10001', '0', '180'),
  eta('3073', '10001', '0', '300'),
  eta('3074', '10001', '0', '900'),
  eta('3075', '10001', '1', '-1'),
  eta('3076', '10001', '1', '600'),
  eta('3077', '10001', '1', '1200'),
  eta('2991', '10002', '0', '-1'),
  eta('2501', '10003', '0', '-3'),
  // 市政府：601 再 90 秒（2 分）、602 再 150 秒，依此類推
  ...CITY_HALL.map((n) => eta(`60${n}1`, `1010${n}`, '0', String(60 * n + 30))),
]
// 另外加上的到站資料，讓內容和之前不一樣（一直沒變會當作停止更新）
let moreEta = []
// 新北市：藍1 停北門（約 420 公尺）
const NTPC_ROUTES = [{ id: '20001', namezh: '藍1', departurezh: '板橋', destinationzh: '北門' }]
const north = offset(300, 300)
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
]
const NTPC_ETA = [{ stopid: '20011', routeid: '20001', goback: '0', estimatetime: '240' }]

fakeApis({
  'GetRoute.gz': () => taipeiGzip(TAIPEI_ROUTES),
  'GetStop.gz': () => taipeiGzip(TAIPEI_STOPS),
  'GetEstimateTime.gz': () => taipeiGzip([...TAIPEI_ETA, ...moreEta]),
  '0ee4e6bf-cee6-4ec8-8fe1-71f544015127': ntpcPages(NTPC_ROUTES),
  '34b402a8-53d9-483d-9406-24a682c2d6dc': ntpcPages(NTPC_STOPS),
  '07f7ccb3-ed00-43c4-966d-08e9dab24e95': ntpcPages(NTPC_ETA),
})
const { default: commandBus } = await import('../commands/bus.js')
const { default: commandRoute, commandLine } = await import('../commands/route.js')

const NAMES = ['台北車站(忠孝)', '北門', '善導寺', '中山堂']
const run = async (command, params) => {
  const event = fakeEvent()
  await command(event, params)
  assert.equal(event.replies.length, 1, '只回覆一次')
  return event.replies[0]
}

test('附近公車：先列 3 個站牌，附上「看更多站牌」', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei' })
  assert.deepEqual(cardNames(reply, NAMES), ['台北車站(忠孝)', '台北車站(忠孝)', '北門'])
  assert.deepEqual(buttonsOf(reply), ['看更多站牌'])
  const { action, location } = parseRefresh(reply.quickReply.items[0].action.data)
  assert.equal(action, 'bus')
  assert.equal(location.more, true)
})

test('看更多站牌：有班車在路上的站牌照距離排，沒有班車的排後面', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei', more: true })
  assert.deepEqual(buttonsOf(reply), [])
  assert.deepEqual(cardNames(reply, NAMES), [
    '台北車站(忠孝)',
    '台北車站(忠孝)',
    '北門',
    '善導寺',
    '中山堂',
  ])
  const [east, west, ntpc, , last] = cardsOf(reply)
  // 同一個站牌的兩條路線合併在一張卡片：在路上的照到站時間，接著是尚未發車
  assert.match(allText(east), /307[\s\S]*往 撫遠街[\s\S]*3 分[\s\S]*299[\s\S]*尚未發車/)
  assert.match(allText(west), /307[\s\S]*往 板橋[\s\S]*10 分/)
  // 新北市的站牌也一起列出
  assert.match(allText(ntpc), /藍1[\s\S]*4 分/)
  assert.match(allText(last), /紅25[\s\S]*末班已過/)
  assert.match(reply.altText, /^附近公車：台北車站\(忠孝\)：307 3 分/)
})

test('指定路線：只列出經過這條路線的站牌，只顯示這條路線', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei', route: '307' })
  const [note, cards] = reply
  assert.equal(note, '只列出附近 3 公里內經過 307 的站牌')
  assert.deepEqual(cardNames(cards, NAMES), ['台北車站(忠孝)', '台北車站(忠孝)', '善導寺'])
  assert.doesNotMatch(allText(cardsOf(cards)[0]), /299/)
})

test('指定的路線附近沒有：建議數字相同的路線，點了直接查', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei', route: '25' })
  assert.equal(reply.text, '附近 3 公里內沒有經過 25 的站牌，要找的是不是：紅25？')
  assert.deepEqual(buttonsOf(reply), ['紅25'])
})

test('看全部路線：只列出那一個站牌', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei', stop: 'L1' })
  const [note, cards] = reply
  assert.equal(note, '「台北車站(忠孝)」的全部路線（共 2 條）')
  assert.equal(cardsOf(cards).length, 1)
})

test('擴大範圍：說明查詢範圍；路線多的站牌只列 2 筆，附上「看全部路線」', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei', radius: 3, more: true })
  const [note, cards] = reply
  assert.equal(note, '查詢範圍：附近 3 公里內')
  const hall = cardsOf(cards).find((card) => allText(card).includes('市政府'))
  assert.match(allText(hall), /601[\s\S]*602/)
  assert.doesNotMatch(allText(hall), /603/)
  assert.ok(allText(hall).includes('看全部 7 條路線'))
})

test('看全部路線：路線多時全部列出，不只 2 筆', async () => {
  const reply = await run(commandBus, { ...CENTER, city: 'Taipei', radius: 3, stop: 'L7' })
  const [note, cards] = reply
  assert.equal(note, '「市政府」的全部路線（共 7 條）')
  assert.match(allText(cardsOf(cards)[0]), /601[\s\S]*607/)
})

test('雙北以外、沒有 TDX 時：說明只有雙北的資料，可以擴大範圍', async () => {
  const reply = await run(commandBus, { latitude: 24.137, longitude: 120.6869, city: 'Taichung' })
  assert.equal(reply.text, '附近 1 公里內查無公車站牌（目前只提供臺北市與新北市的公車資料）')
  assert.deepEqual(buttonsOf(reply), ['擴大到 3 公里'])
})

test('直接查路線：兩個方向各一張路線詳細', async () => {
  const reply = await run(commandLine, { ...CENTER, city: 'Taipei', route: '307' })
  const cards = cardsOf(reply)
  assert.equal(cards.length, 2)
  assert.match(reply.altText, /307 往 撫遠街/)
  assert.match(reply.altText, /307 往 板橋/)
  // 去程那張：依序列出經過的站
  assert.match(allText(cards[0]), /板橋站[\s\S]*台北車站\(忠孝\)[\s\S]*善導寺/)
  assert.deepEqual(buttonsOf(reply), ['附近的 307 站牌'])
})

test('直接查路線：附近沒有這條路線時請使用者確認', async () => {
  const reply = await run(commandLine, { ...CENTER, city: 'Taipei', route: '999' })
  assert.equal(reply.text, '附近 3 公里內找不到 999 的站牌，請確認路線名稱，或換個位置查詢')
  assert.equal(reply.quickReply, undefined)
})

test('公車卡片上點路線：看這條路線的公車在哪', async () => {
  const params = { area: 'tpe', route: '10001', dir: '0', stop: '3072' }
  const reply = await run(commandRoute, params)
  assert.equal(reply.type, 'flex')
  assert.match(reply.altText, /^307 往 撫遠街：/)
  assert.match(allText(reply.contents), /台北車站\(忠孝\)/)
  // 站位資料更新後代號變了：請使用者重新查詢
  const gone = await run(commandRoute, { ...params, stop: '9999' })
  assert.equal(gone, '查不到這條路線的資料，請重新查詢附近公車')
})

// 放在最後：改了現在時間
test('到站時間扣掉抓取後經過的時間', async () => {
  // 先跳到 10 分鐘後，快取都過期，到站時間重新抓到更新過的內容
  moreEta = [eta('9999', '10003', '0', '60')]
  const start = Date.now() + 10 * 60 * 1000
  const now = mock.method(Date, 'now', () => start)
  try {
    const query = { ...CENTER, city: 'Taipei', radius: 3, stop: 'L7' }
    // 601 之後的第一個「N 分」
    const minutes = async () => {
      const [, cards] = await run(commandBus, query)
      return /601[^分]*?(\d+) 分/.exec(allText(cardsOf(cards)[0]))?.[1]
    }
    assert.equal(await minutes(), '2')
    // 25 秒後（到站時間還在快取裡）：601 還要 65 秒
    now.mock.mockImplementation(() => start + 25 * 1000)
    assert.equal(await minutes(), '1')
  } finally {
    now.mock.restore()
  }
})
