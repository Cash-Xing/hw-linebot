import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spacesTrend } from '../utils/spacesTrend.js'

test('空位減少：顯示少了幾格；剩下的撐不過同樣的時間就提醒可能快滿了', () => {
  assert.deepEqual(spacesTrend('70', '100', '500', 25), {
    text: '📉 25 分鐘內少了 30 格',
    color: '#C62828',
  })
  assert.equal(spacesTrend('20', '50', '300', 30).text, '📉 30 分鐘內少了 30 格，可能快滿了')
})

test('空位增加', () => {
  assert.deepEqual(spacesTrend('60', '40', '300', 15), {
    text: '📈 15 分鐘內多了 20 格',
    color: '#2E7D32',
  })
})

test('變化不大或沒有資料時不顯示', () => {
  // 少於 3 格
  assert.equal(spacesTrend('48', '50', '60', 20), null)
  // 少於總車位 5%（1000 格的 5% 是 50 格）
  assert.equal(spacesTrend('560', '600', '1000', 20), null)
  assert.equal(spacesTrend(null, '50', '100', 20), null)
  assert.equal(spacesTrend('50', undefined, '100', 20), null)
  assert.equal(spacesTrend('50', null, '100', 20), null)
})
