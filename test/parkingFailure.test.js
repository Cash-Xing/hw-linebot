// 停車場查詢：部分資料抓不到時（臺北市連不上、新北市的即時車位連不上）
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
  offline,
  offset,
  toTwd97,
} from './helpers/fakeApis.js'

// 抓取失敗會記錄錯誤，測試時不印出來
mock.method(console, 'error', () => {})

fakeApis({
  TCMSV_alldesc: offline,
  TCMSV_allavailable: offline,
  'b1464ef0-9c7c-4a6f-abf7-6bdf32847e68': ntpcPages([
    {
      ID: 'N4',
      NAME: '板橋停車場',
      ADDRESS: '新北市板橋區板橋路1號',
      ...toTwd97(offset(-1500)),
      TOTALCAR: '300',
      TOTALMOTOR: '0',
      PAYEX: '小型車計時40元',
    },
  ]),
  'e09b35a5-a738-48cc-b0f5-570b67ad9c78': offline,
})
const { default: commandParking } = await import('../commands/parking.js')

const query = async (location) => {
  const event = fakeEvent()
  await commandParking(event, { ...location, city: 'Taipei' })
  assert.equal(event.replies.length, 1)
  return event.replies[0]
}

test('臺北市的資料抓不到：仍然列出新北市的停車場，即時車位抓不到時顯示「無即時資料」', async () => {
  const reply = await query(CENTER)
  const cards = cardsOf(reply)
  assert.equal(cards.length, 1)
  assert.match(allText(cards[0]), /板橋停車場/)
  assert.match(allText(cards[0]), /無即時資料/)
})

test('附近沒有抓得到的停車場：說明部分資料抓不到，不說附近沒有停車場', async () => {
  const far = offset(8000)
  const reply = await query({ latitude: far.lat, longitude: far.lng })
  assert.equal(reply.text, '部分停車場資料暫時無法取得，請稍後再試')
  assert.deepEqual(buttonsOf(reply), ['再查一次'])
})
