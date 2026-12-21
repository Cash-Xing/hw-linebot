import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hourlyPrice, summarizeFee } from '../utils/parkingFee.js'

test('抓出汽車每小時的價格', () => {
  assert.deepEqual(summarizeFee('小型車計時30元'), { label: '計時', text: '30 元/時' })
  assert.deepEqual(summarizeFee('小型車：計時 30元/時，大客車60元/時'), {
    label: '計時',
    text: '30 元/時',
  })
  assert.deepEqual(summarizeFee('小型車計時20元;小型車計時30元;機車計次10元;'), {
    label: '計時',
    text: '20～30 元/時',
  })
})

test('半小時的價格換算成每小時', () => {
  assert.equal(summarizeFee('40元/半小時，月租3000元').text, '80 元/時')
  assert.equal(summarizeFee('小型車：每半小時25元').text, '50 元/時')
  assert.equal(summarizeFee('汽車15元/半小時，月租2800元。機車未收費。').text, '30 元/時')
})

test('大型重型機車可以停汽車位，價格不當成機車的', () => {
  const fee = summarizeFee('汽車及大型重型機車：50元/小時 機車：平、假日10元/小時')
  assert.equal(fee.text, '50 元/時')
})

test('抓不到價格時顯示縮短的第一句', () => {
  assert.deepEqual(summarizeFee('50元/次，月租500元'), {
    label: '收費',
    text: '50元/次，月租500元',
  })
  assert.deepEqual(summarizeFee(';'), { label: '收費', text: '未提供' })
  assert.deepEqual(summarizeFee(''), { label: '收費', text: '未提供' })
})

test('最便宜排序用的每小時最低價格', () => {
  assert.equal(hourlyPrice('小型車計時20元;小型車計時30元'), 20)
  assert.equal(hourlyPrice('50元/次'), null)
  assert.equal(hourlyPrice(undefined), null)
})
