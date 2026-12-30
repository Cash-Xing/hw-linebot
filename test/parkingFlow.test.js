// 停車場查詢的完整流程：抓資料（假的雙北開放資料）→ 篩選、排序 → 回覆的卡片、說明與按鈕
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allText,
  buttonsOf,
  cardNames,
  CENTER,
  fakeApis,
  fakeEvent,
  ntpcPages,
  offset,
  skipMinute,
  taipeiXml,
  toTwd97,
} from './helpers/fakeApis.js'

// 現在休息中的營業時間：2 小時後才開始營業（用臺灣時間的整點，不管什麼時候跑測試都是休息中）
const taipeiHour = Number(
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Taipei',
  }).format(new Date()),
)
const clock = (hour) => `${String(hour % 24).padStart(2, '0')}:00:00`
const CLOSED_NOW = `${clock(taipeiHour + 2)}-${clock(taipeiHour + 3)}`

// 臺北市（XML）：忠孝已滿、華山有空位、市民沒有即時車位、休息停車場現在休息中、遠方在 10 公里外
const park = (id, name, position, fields) => ({
  ID: id,
  AREA: '中正區',
  NAME: name,
  ADDRESS: `${name}路1號`,
  ...toTwd97(position),
  TOTALMOTOR: '0',
  ...fields,
})
const TAIPEI_PARKS = [
  park('T1', '忠孝停車場', offset(100), {
    TOTALCAR: '100',
    TOTALMOTOR: '50',
    PAYEX: '小型車計時60元',
  }),
  park('T2', '華山停車場', offset(300), { TOTALCAR: '200', PAYEX: '小型車計時30元' }),
  park('T3', '市民停車場', offset(0, 800), {
    TOTALCAR: '80',
    TOTALMOTOR: '20',
    ChargingStation: '4',
    PAYEX: '小型車計時20元',
  }),
  park('T5', '休息停車場', offset(200), {
    TOTALCAR: '40',
    PAYEX: '小型車計時10元',
    SERVICETIME: CLOSED_NOW,
  }),
  park('T6', '遠方停車場', offset(10000), { TOTALCAR: '500', PAYEX: '小型車計時5元' }),
]
const TAIPEI_SPACES = [
  { ID: 'T1', AVAILABLECAR: '0', AVAILABLEMOTOR: '10' },
  { ID: 'T2', AVAILABLECAR: '50', AVAILABLEMOTOR: '-9' },
  { ID: 'T5', AVAILABLECAR: '30', AVAILABLEMOTOR: '-9' },
  { ID: 'T6', AVAILABLECAR: '400', AVAILABLEMOTOR: '-9' },
]
// 新北市（JSON）：板橋停車場在 1.5 公里外，有汽車即時車位，機車沒有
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
const NTPC_SPACES = [{ ID: 'N4', AVAILABLECAR: '5', AVAILABLEMOTOR: '-9' }]
// 新北市的車位看到數字變動過才會顯示，所以第一次抓到的先給不同的數字
let ntpcSpaces = [{ ID: 'N4', AVAILABLECAR: '6', AVAILABLEMOTOR: '-9' }]

const requests = fakeApis({
  TCMSV_alldesc: () => taipeiXml(TAIPEI_PARKS),
  TCMSV_allavailable: () => taipeiXml(TAIPEI_SPACES),
  'b1464ef0-9c7c-4a6f-abf7-6bdf32847e68': ntpcPages(NTPC_PARKS),
  'e09b35a5-a738-48cc-b0f5-570b67ad9c78': (options) => ntpcPages(ntpcSpaces)(options),
})
const { default: commandParking } = await import('../commands/parking.js')
const { prefetchParking } = await import('../sources/parkingOpenData.js')
await prefetchParking()
ntpcSpaces = NTPC_SPACES
skipMinute()

const NAMES = ['忠孝停車場', '華山停車場', '市民停車場', '板橋停車場', '休息停車場', '遠方停車場']
const query = async (extra = {}) => {
  const event = fakeEvent()
  await commandParking(event, { ...CENTER, city: 'Taipei', ...extra })
  assert.equal(event.replies.length, 1, '只回覆一次')
  return event.replies[0]
}

test('汽車停車場：照距離排，已滿的、休息中的排最後，3 公里外的不列出', async () => {
  const reply = await query()
  assert.deepEqual(cardNames(reply, NAMES), [
    '華山停車場',
    '市民停車場',
    '板橋停車場',
    '忠孝停車場',
    '休息停車場',
  ])
  // 照距離是預設的排法，不用說明，回覆只有卡片
  assert.equal(reply.type, 'flex')
  assert.match(reply.altText, /^附近汽車停車場：華山停車場（[^）]+）剩 50 格/)
  assert.deepEqual(buttonsOf(reply), [
    '最便宜',
    '只看有空位',
    '有充電樁',
    '估算停車費',
    '機車停車場',
  ])
  const [huashan, civic] = reply.contents.contents
  assert.match(allText(huashan), /計時\n30 元\/時/)
  // 沒有即時車位的停車場仍然列出
  assert.match(allText(civic), /無即時資料/)
})

test('只抓雙北的開放資料，沒有連到 TDX', () => {
  assert.ok(requests.length > 0)
  for (const url of requests) {
    assert.match(url, /tcgbusfs\.blob\.core\.windows\.net|data\.ntpc\.gov\.tw/, url)
  }
})

test('最便宜：照每小時價格排，已滿、休息中的仍然排最後', async () => {
  const reply = await query({ sort: 'cheap' })
  const [note, cards] = reply
  assert.match(note, /依每小時價格由低到高排列/)
  assert.deepEqual(cardNames(cards, NAMES), [
    '市民停車場',
    '華山停車場',
    '板橋停車場',
    '忠孝停車場',
    '休息停車場',
  ])
  assert.deepEqual(buttonsOf(reply), [
    '照距離',
    '只看有空位',
    '有充電樁',
    '估算停車費',
    '機車停車場',
  ])
})

test('估算停 2 小時的停車費：卡片上有估算，按鈕可以改時數', async () => {
  const reply = await query({ sort: 'cheap', hours: 2 })
  const [note, cards] = reply
  assert.match(note, /依停 2 小時的估計停車費由低到高排列/)
  assert.match(note, /實際以現場公告為準/)
  assert.deepEqual(cardNames(cards, NAMES).slice(0, 3), ['市民停車場', '華山停車場', '板橋停車場'])
  assert.match(allText(cards.contents.contents[1]), /停 2 小時：約 60 元/)
  const buttons = buttonsOf(reply)
  assert.ok(buttons.includes('停 1 小時') && buttons.includes('停 8 小時'))
  assert.ok(!buttons.includes('停 2 小時'), '已經是停 2 小時，不用再放這個按鈕')
})

test('只看有空位：只留確定有空位、不在休息時間的', async () => {
  const reply = await query({ sort: 'available' })
  const [note, cards] = reply
  assert.match(note, /只列出目前確定有空位、不在休息時間的停車場/)
  assert.deepEqual(cardNames(cards, NAMES), ['華山停車場', '板橋停車場'])
})

test('有充電樁：只留有充電樁的，說明新北市沒有這項資料；機車停車場忽略這個條件', async () => {
  const reply = await query({ sort: 'charging' })
  const [note, cards] = reply
  assert.match(note, /只列出有充電樁的停車場/)
  assert.match(note, /新北市的資料沒有提供充電樁資訊/)
  assert.deepEqual(cardNames(cards, NAMES), ['市民停車場'])
  assert.ok(!buttonsOf(reply).includes('有充電樁'))
  const south = offset(-3500)
  const empty = await query({ latitude: south.lat, longitude: south.lng, sort: 'charging' })
  assert.match(empty.text, /查無有充電樁的汽車停車場（新北市的資料沒有提供充電樁資訊）/)
  const motor = await query({ vehicle: 'motor', sort: 'charging' })
  assert.equal(cardNames(motor, NAMES).length, 3)
})

test('機車停車場：只列出有機車格的，沒有「最便宜」與估算停車費', async () => {
  const reply = await query({ vehicle: 'motor' })
  assert.deepEqual(cardNames(reply, NAMES), ['忠孝停車場', '市民停車場', '板橋停車場'])
  assert.match(reply.altText, /^附近機車停車場：忠孝停車場（[^）]+）剩 10 格/)
  assert.deepEqual(buttonsOf(reply), ['只看有空位', '汽車停車場'])
})

test('擴大到 5 公里：前面說明查詢範圍', async () => {
  const reply = await query({ radius: 5 })
  const [note, cards] = reply
  assert.equal(note, '查詢範圍：附近 5 公里內')
  assert.ok(!cardNames(cards, NAMES).includes('遠方停車場'), '10 公里外仍然不列出')
})

test('雙北以外、沒有 TDX 時：說明只有雙北的資料，可以擴大範圍', async () => {
  const taichung = { latitude: 24.137, longitude: 120.6869, city: 'Taichung' }
  const car = await query(taichung)
  assert.equal(car.text, '附近 3 公里內查無汽車停車場（目前只提供臺北市與新北市的停車場資料）')
  assert.equal(buttonsOf(car)[0], '擴大到 5 公里')
  const motor = await query({ ...taichung, vehicle: 'motor' })
  assert.equal(motor.text, '附近 3 公里內查無機車停車場（機車停車場目前只有臺北市、新北市的資料）')
})
