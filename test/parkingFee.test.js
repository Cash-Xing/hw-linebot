import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hourlyPrice, summarizeFee, summarizeMotorFee } from '../utils/parkingFee.js'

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

test('機車的收費：計次、計時、免費', () => {
  const cases = [
    ['機車計次20元;機車月租300元;身障機車月租150元;', '計次', '20 元/次'],
    ['機車計時10元;', '計時', '10 元/時'],
    ['機車免費;', '收費', '免費'],
    ['小型車：計時 30元/時。機車：20元/次，隔日另計，季租：全日900元。', '計次', '20 元/次'],
    ['計次：小型車100元/次、機車25元/次。月租：小型車4,000元/月。', '計次', '25 元/次'],
    ['計時：小型車150元/時，機車30元/時，停車全程以半小時計。', '計時', '30 元/時'],
    ['小型車：計時 40元/時。機車：免費停車。', '收費', '免費'],
    ['計時：小型車(含大型重型機車)20元/時。免費停車：機車。', '收費', '免費'],
  ]
  for (const [payment, label, text] of cases) {
    assert.deepEqual(summarizeMotorFee(payment), { label, text }, payment)
  }
})

test('機車的收費：同一段先寫計時、再寫每日上限時，用計時', () => {
  assert.deepEqual(summarizeMotorFee('機車10元/時，當日單次最高收費上限20元/次；月租300元/月。'), {
    label: '計時',
    text: '10 元/時',
  })
})

test('機車的收費：只有月租、重型機車或沒有提到機車時是未提供', () => {
  for (const payment of [
    '月租：小型車夜間1,800元/月，機車全日200元/月。',
    '小型車計時30元;重型機車計時30元;',
    '小型車計時30元',
    '',
    undefined,
  ]) {
    assert.deepEqual(summarizeMotorFee(payment), { label: '收費', text: '未提供' }, payment)
  }
})
