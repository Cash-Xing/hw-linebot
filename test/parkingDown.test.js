// 停車場查詢：雙北的資料都抓不到時，回覆稍後再試，附上「再查一次」按鈕（用同樣的位置與條件）
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { buttonsOf, CENTER, fakeApis, fakeEvent, offline } from './helpers/fakeApis.js'
import { parseRefresh } from '../utils/refresh.js'

mock.method(console, 'error', () => {})

fakeApis({
  TCMSV_alldesc: offline,
  TCMSV_allavailable: offline,
  'b1464ef0-9c7c-4a6f-abf7-6bdf32847e68': offline,
  'e09b35a5-a738-48cc-b0f5-570b67ad9c78': offline,
})
const { default: commandParking } = await import('../commands/parking.js')

test('資料都抓不到：稍後再試，「再查一次」帶著同樣的查詢條件', async () => {
  for (const [vehicle, name, action] of [
    ['car', '汽車停車場', 'parking'],
    ['motor', '機車停車場', 'motor'],
  ]) {
    const event = fakeEvent()
    await commandParking(event, { ...CENTER, city: 'Taipei', vehicle, sort: 'available' })
    assert.equal(event.replies.length, 1)
    const [reply] = event.replies
    assert.equal(reply.text, `${name}資料暫時無法取得，請稍後再試`)
    assert.deepEqual(buttonsOf(reply), ['再查一次'])
    const retry = parseRefresh(reply.quickReply.items[0].action.data)
    assert.equal(retry.action, action)
    assert.equal(retry.location.sort, 'available')
    assert.equal(retry.location.latitude, CENTER.latitude)
  }
})
