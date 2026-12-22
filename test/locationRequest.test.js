import { test } from 'node:test'
import assert from 'node:assert/strict'
import { locationItems } from '../utils/locationRequest.js'
import { parseRefresh } from '../utils/refresh.js'

const labels = (items) => items.map((item) => item.action.label)

test('請傳位置時：汽車停車場可以改查機車停車場，反過來也可以', () => {
  const parking = locationItems('parking', null)
  assert.deepEqual(labels(parking), ['傳送位置', '改查機車停車場'])
  assert.deepEqual(parking[1].action, {
    type: 'message',
    label: '改查機車停車場',
    text: '查詢附近機車停車場',
  })
  const motor = locationItems('motor', null)
  assert.deepEqual(labels(motor), ['傳送位置', '改查汽車停車場'])
  assert.equal(motor[1].action.text, '查詢附近汽車停車場')
})

test('公車、路邊停車格沒有切換按鈕', () => {
  assert.deepEqual(labels(locationItems('bus', null)), ['傳送位置'])
  assert.deepEqual(labels(locationItems('street', null)), ['傳送位置'])
})

test('24 小時內查過時，多一個「用上次的位置」', () => {
  const location = { latitude: 25.0478, longitude: 121.517, city: 'Taipei' }
  const items = locationItems('motor', location)
  assert.deepEqual(labels(items), ['傳送位置', '用上次的位置', '改查汽車停車場'])
  assert.equal(parseRefresh(items[1].action.data).action, 'motor')
  const line = locationItems('line', location, { route: '307' })
  assert.equal(parseRefresh(line[1].action.data).location.route, '307')
})
