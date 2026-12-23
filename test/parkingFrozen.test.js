// 即時車位資料沒有更新：整個城市的剩餘車位超過 30 分鐘完全沒變（例如新北市的資料停在同一份）
// 卡片不顯示車位數（當作沒有即時資料），回覆前面說明；資料恢復變動後照常顯示
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allText,
  cardNames,
  cardsOf,
  CENTER,
  fakeApis,
  fakeEvent,
  ntpcPages,
  offset,
  taipeiXml,
  toTwd97,
} from './helpers/fakeApis.js'

// 用假的時間：每次查詢前把時間往後跳，剩餘車位的快取（1 分鐘）就會過期，重新抓
const realNow = Date.now
let skew = 0
mock.method(Date, 'now', () => realNow.call(Date) + skew)
const MINUTE = 60 * 1000
const later = (ms) => {
  skew += ms
}

// 臺北市的華山停車場、新北市的板橋停車場（都在 3 公里內）
const TAIPEI_PARKS = [
  {
    ID: 'T2',
    AREA: '中正區',
    NAME: '華山停車場',
    ADDRESS: '華山路1號',
    ...toTwd97(offset(300)),
    TOTALCAR: '200',
    TOTALMOTOR: '0',
    PAYEX: '小型車計時30元',
  },
]
const NTPC_PARKS = [
  {
    ID: 'N4',
    NAME: '板橋停車場',
    ADDRESS: '新北市板橋區板橋路1號',
    ...toTwd97(offset(-1500)),
    TOTALCAR: '300',
    TOTALMOTOR: '100',
    PAYEX: '小型車計時40元',
  },
]
// 臺北市的剩餘車位每次抓都不一樣（有在更新）；新北市的由 ntpcCars 決定（不改就一直一樣）
let taipeiCars = 50
let ntpcCars = '42'
fakeApis({
  TCMSV_alldesc: () => taipeiXml(TAIPEI_PARKS),
  TCMSV_allavailable: () => {
    taipeiCars += 1
    return taipeiXml([{ ID: 'T2', AVAILABLECAR: String(taipeiCars), AVAILABLEMOTOR: '-9' }])
  },
  'b1464ef0-9c7c-4a6f-abf7-6bdf32847e68': ntpcPages(NTPC_PARKS),
  'e09b35a5-a738-48cc-b0f5-570b67ad9c78': (options) => {
    return ntpcPages([{ ID: 'N4', AVAILABLECAR: ntpcCars }])(options)
  },
})
const { default: commandParking } = await import('../commands/parking.js')
const { sourceStatus } = await import('../utils/sourceStatus.js')

const NAMES = ['華山停車場', '板橋停車場']
const query = async () => {
  const event = fakeEvent()
  await commandParking(event, { ...CENTER, city: 'Taipei' })
  assert.equal(event.replies.length, 1, '只回覆一次')
  return event.replies[0]
}
// 某個停車場的卡片文字
const cardText = (reply, name) => {
  const index = cardNames(reply, NAMES).indexOf(name)
  assert.notEqual(index, -1, `回覆裡有${name}`)
  return allText(cardsOf(reply)[index])
}
const FROZEN_NOTE = /新北市的即時車位資料已經超過 30 分鐘完全沒有變動/

test('剛開始：新北市的車位照常顯示', async () => {
  const reply = await query()
  assert.match(cardText(reply, '板橋停車場'), /\n42\n格空位 \/ 共 300 格/)
  assert.doesNotMatch(allText(reply), FROZEN_NOTE)
  assert.equal(sourceStatus()['新北市剩餘車位'].state, '正常')
})

test('不到 30 分鐘沒變：仍然照常顯示', async () => {
  later(29 * MINUTE)
  const reply = await query()
  assert.match(cardText(reply, '板橋停車場'), /\n42\n格空位/)
  assert.doesNotMatch(allText(reply), FROZEN_NOTE)
})

test('超過 30 分鐘完全沒變：新北市不顯示車位數並說明，臺北市照常顯示', async () => {
  later(2 * MINUTE)
  const reply = await query()
  // 回覆是 [說明, 卡片]
  assert.ok(Array.isArray(reply))
  assert.match(reply[0], FROZEN_NOTE)
  const banqiao = cardText(reply, '板橋停車場')
  assert.match(banqiao, /共 300 格・即時車位資料沒有更新，先不顯示/)
  assert.match(banqiao, /無即時資料/)
  assert.doesNotMatch(banqiao, /\b42\b|車位更新於|沒有提供即時車位/)
  assert.match(cardText(reply, '華山停車場'), /剩 \d+ 格|車位更新於/)
  assert.match(reply[1].altText, /板橋停車場（[^）]+）無即時資料/)

  // GET /health：新北市是「沒有更新」，記下內容最近一次變動的時間；臺北市正常
  const ntpc = sourceStatus()['新北市剩餘車位']
  assert.equal(ntpc.state, '沒有更新')
  assert.match(ntpc.unchangedSince, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(sourceStatus()['臺北市剩餘車位'].state, '正常')
  assert.equal(sourceStatus()['臺北市剩餘車位'].unchangedSince, undefined)
})

test('只看有空位：沒有更新的城市不算確定有空位', async () => {
  later(2 * MINUTE)
  const event = fakeEvent()
  await commandParking(event, { ...CENTER, city: 'Taipei', sort: 'available' })
  assert.deepEqual(cardNames(event.replies[0], NAMES), ['華山停車場'])
})

test('機車停車場：新北市本來就沒有即時機車位，照樣說「沒有提供」，不加上沒有更新的說明', async () => {
  later(2 * MINUTE)
  const event = fakeEvent()
  await commandParking(event, { ...CENTER, city: 'Taipei', vehicle: 'motor' })
  const reply = event.replies[0]
  assert.doesNotMatch(allText(reply), /沒有更新/)
  assert.match(allText(reply), /這座停車場沒有提供即時機車位/)
})

test('資料恢復變動：馬上照常顯示，/health 也恢復正常', async () => {
  later(2 * MINUTE)
  ntpcCars = '41'
  const reply = await query()
  assert.match(cardText(reply, '板橋停車場'), /\n41\n格空位/)
  assert.doesNotMatch(allText(reply), FROZEN_NOTE)
  assert.equal(sourceStatus()['新北市剩餘車位'].state, '正常')
  assert.equal(sourceStatus()['新北市剩餘車位'].unchangedSince, undefined)
})
