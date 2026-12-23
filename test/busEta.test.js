// 到站時間的倒數：新北市約 2 分鐘才更新一次秒數，中間重抓會拿到一樣的內容，要從第一次看到的時間繼續倒數
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allText,
  buttonsOf,
  cardsOf,
  CENTER,
  fakeApis,
  fakeEvent,
  ntpcPages,
  offset,
  taipeiGzip,
} from './helpers/fakeApis.js'

// 資料停止更新時會記錄錯誤，測試時不印出來
mock.method(console, 'error', () => {})

// 用假的時間：每次往後跳超過 30 秒，到站時間的快取就會過期，重新抓
const realNow = Date.now
let skew = 0
mock.method(Date, 'now', () => realNow.call(Date) + skew)
const later = (seconds) => {
  skew += seconds * 1000
}

// 新北市的北門站，藍1 與藍2 都有停；etaRows 是現在的到站資料（秒數）
const near = offset(100)
const stop = (id, routeid) => ({
  id,
  stoplocationid: 'L5',
  namezh: '北門',
  address: '新北市北門旁',
  latitude: near.lat,
  longitude: near.lng,
  routeid,
  goback: '0',
  seqno: '1',
})
const eta = (first, second) => [
  { stopid: '1', routeid: '20001', goback: '0', estimatetime: String(first) },
  { stopid: '2', routeid: '20002', goback: '0', estimatetime: String(second) },
]
let etaRows = eta(600, 1200)
fakeApis({
  'GetRoute.gz': () => taipeiGzip([]),
  'GetStop.gz': () => taipeiGzip([]),
  'GetEstimateTime.gz': () => taipeiGzip([]),
  '0ee4e6bf-cee6-4ec8-8fe1-71f544015127': ntpcPages([
    { id: '20001', namezh: '藍1', departurezh: '板橋', destinationzh: '北門' },
    { id: '20002', namezh: '藍2', departurezh: '板橋', destinationzh: '北門' },
  ]),
  '34b402a8-53d9-483d-9406-24a682c2d6dc': ntpcPages([stop('1', '20001'), stop('2', '20002')]),
  '07f7ccb3-ed00-43c4-966d-08e9dab24e95': (options) => ntpcPages(etaRows)(options),
})
const { default: commandBus } = await import('../commands/bus.js')
const { formatTime } = await import('../utils/format.js')
const { sourceStatus } = await import('../utils/sourceStatus.js')

const query = async () => {
  const event = fakeEvent()
  await commandBus(event, { ...CENTER, city: 'NewTaipei' })
  assert.equal(event.replies.length, 1, '只回覆一次')
  return event.replies[0]
}
// 藍1 還有幾分鐘
const minutes = (reply) => /藍1[^分]*?(\d+) 分/.exec(allText(cardsOf(reply)[0]))?.[1]

test('重抓拿到一樣的內容：繼續倒數，不會停在 10 分；時間是第一次看到的時間', async () => {
  const seenAt = Date.now()
  assert.equal(minutes(await query()), '10')
  later(60)
  assert.equal(minutes(await query()), '9')
  later(60)
  const reply = await query()
  assert.equal(minutes(reply), '8')
  assert.ok(allText(reply).includes(`到站時間更新於 ${formatTime(seenAt)}`))
})

test('資料更新中（抓到的不完整）：沿用 2 分鐘內抓到的資料，期限照抓取時間算', async () => {
  // 這份內容第一次看到已經超過 2 分鐘，但上次抓取是 40 秒前，仍然可以沿用
  etaRows = []
  later(40)
  assert.equal(minutes(await query()), '7')
})

test('內容更新後：從新的秒數開始倒數', async () => {
  etaRows = eta(300, 900)
  later(40)
  assert.equal(minutes(await query()), '5')
  later(60)
  assert.equal(minutes(await query()), '4')
})

test('超過 10 分鐘完全沒變：當作停止更新，不讓公車一班一班倒數到消失', async () => {
  etaRows = eta(1800, 2400)
  later(40)
  assert.equal(minutes(await query()), '30')
  later(9 * 60)
  assert.equal(minutes(await query()), '21')
  later(2 * 60)
  const reply = await query()
  assert.equal(reply.text, '公車到站資料更新中，請稍後再試')
  assert.deepEqual(buttonsOf(reply), ['再查一次'])
  const status = sourceStatus()['新北市公車到站資料']
  assert.equal(status.state, '抓不到')
  assert.equal(status.lastError.message, '新北市公車到站資料超過 10 分鐘沒有更新')
  // 恢復更新後照常顯示
  etaRows = eta(120, 600)
  later(40)
  assert.equal(minutes(await query()), '2')
  assert.equal(sourceStatus()['新北市公車到站資料'].state, '正常')
})

test('深夜都是「末班已過」：內容本來就不會變，照常顯示，時間是抓取的時間', async () => {
  etaRows = eta(-3, -3)
  later(40)
  await query()
  later(20 * 60)
  const reply = await query()
  assert.match(allText(reply), /末班已過/)
  assert.ok(allText(reply).includes(`到站時間更新於 ${formatTime(Date.now())}`))
})
