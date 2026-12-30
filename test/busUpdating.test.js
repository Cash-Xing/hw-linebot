// 新北市的到站資料更新中（先清空、約 30 秒才補齊）、又沒有舊資料可以沿用：先改查 TDX，不讓使用者一直等
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allText,
  cardsOf,
  CENTER,
  fakeApis,
  fakeEvent,
  ntpcPages,
  offset,
  taipeiGzip,
  useTdx,
} from './helpers/fakeApis.js'

const near = offset(100)
let etaRows = []
const requests = fakeApis({
  ...useTdx(),
  'GetRoute.gz': () => taipeiGzip([]),
  'GetStop.gz': () => taipeiGzip([]),
  'GetEstimateTime.gz': () => taipeiGzip([]),
  '0ee4e6bf-cee6-4ec8-8fe1-71f544015127': ntpcPages([
    { id: '20001', namezh: '藍1', departurezh: '板橋', destinationzh: '北門' },
  ]),
  '34b402a8-53d9-483d-9406-24a682c2d6dc': ntpcPages([
    {
      id: '20011',
      stoplocationid: 'L5',
      namezh: '北門',
      address: '新北市北門旁',
      latitude: near.lat,
      longitude: near.lng,
      routeid: '20001',
      goback: '0',
      seqno: '1',
    },
  ]),
  // 查詢期間都是清空的狀態
  '07f7ccb3-ed00-43c4-966d-08e9dab24e95': (options) => ntpcPages(etaRows)(options),
  '/EstimatedTimeOfArrival/City/NewTaipei': () => [
    {
      StopUID: 'NWT20011',
      RouteUID: 'NWT20001',
      RouteName: { Zh_tw: '藍1' },
      Direction: 0,
      EstimateTime: 360,
      StopStatus: 0,
    },
  ],
})
for (const method of ['log', 'warn', 'error']) mock.method(console, method, () => {})
const { default: commandBus } = await import('../commands/bus.js')

test('等 6 秒還沒補齊：改用 TDX 的到站時間回覆，並標示資料來源', async () => {
  const event = fakeEvent()
  const started = Date.now()
  await commandBus(event, CENTER)
  // 補齊資料，背景裡的等待才會結束，測試不用多等到 40 秒的期限
  etaRows = [{ stopid: '20011', routeid: '20001', goback: '0', estimatetime: '300' }]
  const seconds = (Date.now() - started) / 1000
  assert.ok(seconds >= 5 && seconds < 15, `花了 ${seconds} 秒`)
  assert.equal(event.replies.length, 1)
  const text = allText(cardsOf(event.replies[0])[0])
  assert.match(text, /藍1[\s\S]*往 北門[\s\S]*6 分/)
  assert.match(text, /資料來源：交通部 TDX 平臺/)
  assert.equal(requests.filter((url) => url.includes('/City/NewTaipei')).length, 1)
})
