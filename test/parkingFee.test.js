import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  estimateFee,
  hourlyMidPrice,
  hourlyPrice,
  summarizeFee,
  summarizeMotorFee,
} from '../utils/parkingFee.js'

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

test('沒有寫「/時」的計時價格（臺北市建國北路高架橋下、三號水門）', () => {
  const bridge =
    '計時：小型車(含大型重型機車)40元(0700-2130)、10元(2130-0700)，全程以半小時計。月租：小型車全日5,000元/月。免費停車：機車。'
  assert.deepEqual(summarizeFee(bridge), { label: '計時', text: '10～40 元/時' })
  assert.equal(hourlyMidPrice(bridge), 25)
  assert.equal(estimateFee(bridge, 2).text, '約 20～80 元')
  // 大型車的 40 元、月租的 2,400 元不算
  const gate =
    '計時:小型車30元，大型車40元，全程以半小時計費。月租:小型車全日2,400元月，大型車全日5,760元。'
  assert.equal(summarizeFee(gate).text, '30 元/時')
  // 有寫單位的照單位算
  assert.equal(summarizeFee('計時：小型車30元/半小時').text, '60 元/時')
  assert.equal(hourlyMidPrice('計時：小型車30元/次'), null)
})

test('第一句以其他車種開頭：顯示小型車的收費，先找不是月租的', () => {
  const text = (payment) => summarizeFee(payment).text
  assert.equal(
    text('大型車計時100元;大型車月租6000元;小型車計次200元;小型車月租3000元;'),
    '小型車計次200元',
  )
  assert.equal(text('大型車計次100元;小型車月租3000元;小型車計次50元;'), '小型車計次50元')
  assert.equal(text('大型車月租4000元;小型車月租2000元;'), '小型車月租2000元')
  assert.equal(text('大型車計次100元;'), '大型車計次100元')
  // 「月租：」後面才寫車種：拿掉第一句會看不出是月租，照原本的顯示
  assert.equal(
    text('月租：機車全日1,000元/月。小型車平面車位3,500元。'),
    '月租：機車全日1,000元/月',
  )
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

test('每小時價格太高的當成資料寫錯（其實是月租）', () => {
  assert.deepEqual(summarizeFee('小型車計時20元;小型車計時10元;小型車計時2200元;'), {
    label: '計時',
    text: '10～20 元/時',
  })
  assert.equal(hourlyPrice('小型車計時4300元;'), null)
  assert.deepEqual(summarizeFee('計時：小型車300元/時，停車全程以半小時計。'), {
    label: '計時',
    text: '300 元/時',
  })
})

test('停車費試算：每小時價格乘上時數', () => {
  assert.deepEqual(estimateFee('小型車計時60元;', 2), { low: 120, high: 120, text: '約 120 元' })
  assert.equal(
    estimateFee('計時:汽車40元/時(08-20)，30元/時(20-08)，全程以半小時計費', 2).text,
    '約 60～80 元',
  )
  assert.equal(estimateFee('小型車計時20元;小型車計時2200元;', 3).text, '約 60 元')
})

test('停車費試算：有汽車的當日最高收費時不超過上限，機車的上限不算', () => {
  const capped =
    '計時：小型車20元/時，當日單次停車最高收費上限150元/日，隔日另計，大客車40元/時，當日單次停車最高收費上限300元/日'
  assert.equal(estimateFee(capped, 3).text, '約 60 元')
  assert.deepEqual(estimateFee(capped, 8), { low: 150, high: 150, text: '150 元（當日最高）' })
  const range = '計時:汽車40元/時(08-20)，30元/時(20-08)，當日最高上限230元，全程以半小時計費'
  assert.equal(estimateFee(range, 7).text, '約 210～230 元（當日最高 230 元）')
  const motorCap = '計時：小型車80元/時，機車10元/時，當日單次停車最高收費上限20元/次，隔日另計'
  assert.equal(estimateFee(motorCap, 3).text, '約 240 元')
})

test('停車費試算：只有計次、免費、抓不到價格', () => {
  assert.equal(estimateFee('小型車計次100元;小型車月租1800元;', 3).text, '100 元（計次）')
  assert.equal(estimateFee('小型車計次60元;小型車計次120元;', 2).text, '60～120 元（計次）')
  // 大客車、機車的計次不算
  assert.equal(estimateFee('計次：大型車100元/次。機車計次10元;', 2), null)
  assert.equal(estimateFee('小型車免費;', 5).text, '免費')
  assert.equal(estimateFee('小型車月租3000元;', 2), null)
  assert.equal(estimateFee('', 2), null)
  assert.equal(estimateFee('小型車計時60元;', 0), null)
})

test('停車費試算：限團體活動才開放的計次、重型機車的計次不算', () => {
  for (const payment of [
    '季票：4,500元。年票：15,000元。計次：30元/次(限團體租借本校場地時臨時使用)。',
    '小型車： 計次 、限團體辦理活動日當日60元/次，隔日另計，6000元/季。',
    '季票：6,000元/季。假日租用：100元/次(限長期租借本校球場團體租用)',
    '機車計次30元;機車月租300元;身障機車月租150元;重型機車計次40元;',
  ]) {
    assert.equal(estimateFee(payment, 2), null, payment)
  }
  assert.equal(
    estimateFee('小型車計次60元;小型車月租1800元;重型機車計次60元;', 2).text,
    '60 元（計次）',
  )
})

test('「最便宜」用每小時價格的中間值，避免只有夜間便宜的排到前面', () => {
  const night = '小型車：計時 30元/時(09-18)，10元/時(18-09)，全程以半小時計'
  assert.equal(hourlyPrice(night), 10)
  assert.equal(hourlyMidPrice(night), 20)
  assert.equal(hourlyMidPrice('小型車計時60元;'), 60)
  assert.equal(hourlyMidPrice('小型車月租3000元;'), null)
  assert.equal(hourlyMidPrice(''), null)
})
