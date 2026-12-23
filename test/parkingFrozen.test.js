// 即時車位資料有沒有在更新：沒有確定在更新的（剛啟動還沒看到變動、或停在舊資料）不顯示車位數，並說明原因
// 臺北市看資料寫的更新時間；新北市的資料沒有時間，看內容有沒有變動。恢復更新後照常顯示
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
// 臺北市的剩餘車位每次抓都不一樣，更新時間是 taipeiAge 之前；新北市的由 ntpcCars 決定（不改就一直一樣）
let taipeiCars = 50
let taipeiAge = 4 * MINUTE
let ntpcCars = '42'
fakeApis({
  TCMSV_alldesc: () => taipeiXml(TAIPEI_PARKS),
  TCMSV_allavailable: () => {
    taipeiCars += 1
    const spaces = [{ ID: 'T2', AVAILABLECAR: String(taipeiCars), AVAILABLEMOTOR: '-9' }]
    return taipeiXml(spaces, Date.now() - taipeiAge)
  },
  'b1464ef0-9c7c-4a6f-abf7-6bdf32847e68': ntpcPages(NTPC_PARKS),
  'e09b35a5-a738-48cc-b0f5-570b67ad9c78': (options) => {
    return ntpcPages([{ ID: 'N4', AVAILABLECAR: ntpcCars }])(options)
  },
})
const { default: commandParking } = await import('../commands/parking.js')
const { FROZEN_MS, freshnessOf } = await import('../sources/parkingOpenData.js')
const { formatTime } = await import('../utils/format.js')
const { sourceStatus, taipeiTime } = await import('../utils/sourceStatus.js')

const NAMES = ['華山停車場', '板橋停車場']
const query = async (extra = {}) => {
  const event = fakeEvent()
  await commandParking(event, { ...CENTER, city: 'Taipei', ...extra })
  assert.equal(event.replies.length, 1, '只回覆一次')
  return event.replies[0]
}
// 某個停車場的卡片文字
const cardText = (reply, name) => {
  const index = cardNames(reply, NAMES).indexOf(name)
  assert.notEqual(index, -1, `回覆裡有${name}`)
  return allText(cardsOf(reply)[index])
}
const stateOf = (city) => sourceStatus()[`${city}剩餘車位`]
const FROZEN_NOTE = '新北市的即時車位資料已經超過 30 分鐘沒有更新，先不顯示新北市停車場的車位數'
const HIDDEN = /即時車位資料(已經|有沒有|沒有更新)/

test('判斷有沒有在更新：有資料時間的一啟動就知道，沒有的要看到內容變動', () => {
  const at = Date.now()
  const state = (values) =>
    freshnessOf({ at, dataAt: null, changedAt: at, changed: false, ...values })
  assert.equal(state({ dataAt: at - 5 * MINUTE }), 'fresh')
  assert.equal(state({ dataAt: at - FROZEN_MS }), 'frozen')
  // 更新時間一直在變、內容卻完全沒變，也是沒有更新
  assert.equal(state({ dataAt: at, changedAt: at - FROZEN_MS }), 'frozen')
  assert.equal(state({}), 'checking')
  assert.equal(state({ changed: true }), 'fresh')
  assert.equal(state({ changed: true, changedAt: at - FROZEN_MS }), 'frozen')
})

test('剛啟動：新北市還沒看到變動，先不顯示車位數；臺北市照常顯示，時間是資料寫的時間', async () => {
  const [note, cards] = await query()
  assert.equal(
    note,
    '機器人剛啟動，還在確認新北市的即時車位資料有沒有更新，先不顯示新北市停車場的車位數',
  )
  const banqiao = cardText(cards, '板橋停車場')
  assert.match(banqiao, /共 300 格・還在確認即時車位資料有沒有更新，先不顯示/)
  assert.doesNotMatch(banqiao, /\b42\b|車位更新於/)
  const huashan = cardText(cards, '華山停車場')
  assert.match(huashan, /格空位 \/ 共 200 格/)
  assert.ok(huashan.includes(`車位更新於 ${formatTime(Date.now() - taipeiAge)}`))
  assert.equal(stateOf('新北市').state, '確認中')
  assert.equal(stateOf('臺北市').state, '正常')
})

test('啟動後超過 30 分鐘都沒變：從「還在確認」變成「沒有更新」，不會顯示過舊數字', async () => {
  later(29 * MINUTE)
  assert.match((await query())[0], /還在確認新北市/)
  later(2 * MINUTE)
  const [note, cards] = await query()
  assert.equal(note, FROZEN_NOTE)
  const banqiao = cardText(cards, '板橋停車場')
  assert.match(banqiao, /共 300 格・即時車位資料沒有更新，先不顯示/)
  assert.match(banqiao, /無即時資料/)
  assert.doesNotMatch(banqiao, /\b42\b|車位更新於|沒有提供即時車位/)
  assert.match(cards.altText, /板橋停車場（[^）]+）無即時資料/)
  assert.equal(stateOf('新北市').state, '沒有更新')
  assert.equal(stateOf('新北市').unchangedSince, taipeiTime(Date.now() - 31 * MINUTE).slice(0, 19))
  assert.equal(stateOf('臺北市').unchangedSince, undefined)
})

test('只看有空位：說明沒有列入新北市的停車場，不讓人以為附近都滿了', async () => {
  later(2 * MINUTE)
  const why = '新北市的即時車位資料已經超過 30 分鐘沒有更新，所以沒有列入新北市的停車場'
  // 還有臺北市的可以列
  const [note, cards] = await query({ sort: 'available' })
  assert.deepEqual(cardNames(cards, NAMES), ['華山停車場'])
  assert.ok(note.split('\n').includes(why))
  // 附近只有新北市的停車場：一座都列不出來
  const south = offset(-4000)
  const empty = await query({ latitude: south.lat, longitude: south.lng, sort: 'available' })
  assert.equal(empty.text, `附近 3 公里內沒有確定有空位、不在休息時間的汽車停車場\n${why}`)
})

test('機車停車場：新北市本來就沒有即時機車位，照樣說「沒有提供」，不加上沒有更新的說明', async () => {
  later(2 * MINUTE)
  const reply = await query({ vehicle: 'motor' })
  assert.doesNotMatch(allText(reply), HIDDEN)
  assert.match(allText(reply), /這座停車場沒有提供即時機車位/)
})

test('新北市的數字變動後馬上照常顯示；之後 30 分鐘內沒變也照常，時間是內容變動的時間', async () => {
  later(2 * MINUTE)
  ntpcCars = '41'
  const changedAt = Date.now()
  let reply = await query()
  assert.match(cardText(reply, '板橋停車場'), /\n41\n格空位 \/ 共 300 格/)
  assert.equal(reply.type, 'flex', '沒有說明文字')
  assert.equal(stateOf('新北市').state, '正常')
  assert.equal(stateOf('新北市').unchangedSince, undefined)

  later(29 * MINUTE)
  reply = await query()
  const banqiao = cardText(reply, '板橋停車場')
  assert.match(banqiao, /\n41\n格空位/)
  assert.ok(banqiao.includes(`車位更新於 ${formatTime(changedAt)}`))

  later(2 * MINUTE)
  assert.equal((await query())[0], FROZEN_NOTE)
})

test('臺北市的更新時間太舊：馬上不顯示臺北市的車位數，就算數字有變', async () => {
  later(2 * MINUTE)
  taipeiAge = 40 * MINUTE
  ntpcCars = '40'
  const [note, cards] = await query()
  assert.equal(note, '臺北市的即時車位資料已經超過 30 分鐘沒有更新，先不顯示臺北市停車場的車位數')
  assert.match(cardText(cards, '華山停車場'), /即時車位資料沒有更新，先不顯示/)
  assert.match(cardText(cards, '板橋停車場'), /\n40\n格空位/)
  assert.equal(stateOf('臺北市').state, '沒有更新')
  assert.equal(stateOf('臺北市').unchangedSince, taipeiTime(Date.now() - taipeiAge))
})
