import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isHelpRequest, parseQuickQuery } from '../utils/quickQuery.js'

test('一句話查詢：地名在前或在後都可以', () => {
  assert.deepEqual(parseQuickQuery('台北101 停車場'), { kind: 'parking', place: '台北101' })
  assert.deepEqual(parseQuickQuery('台北101停車場'), { kind: 'parking', place: '台北101' })
  assert.deepEqual(parseQuickQuery('停車場 台北101'), { kind: 'parking', place: '台北101' })
  assert.deepEqual(parseQuickQuery('板橋車站附近的公車'), { kind: 'bus', place: '板橋車站' })
  assert.deepEqual(parseQuickQuery('新竹車站客運'), { kind: 'bus', place: '新竹車站' })
})

test('拿掉常見的贅字', () => {
  assert.deepEqual(parseQuickQuery('查詢台北101附近的停車場'), {
    kind: 'parking',
    place: '台北101',
  })
  assert.deepEqual(parseQuickQuery('請問西門町附近停車場在哪'), {
    kind: 'parking',
    place: '西門町',
  })
  assert.deepEqual(parseQuickQuery('台中車站有哪些公車？'), { kind: 'bus', place: '台中車站' })
  assert.deepEqual(parseQuickQuery('台北101附近有哪些停車位'), {
    kind: 'parking',
    place: '台北101',
  })
})

test('路邊停車格不會被當成停車場', () => {
  assert.deepEqual(parseQuickQuery('台北101 路邊停車格'), { kind: 'street', place: '台北101' })
})

test('只有關鍵字或像聊天的句子：沒有地名', () => {
  assert.deepEqual(parseQuickQuery('公車'), { kind: 'bus', place: '' })
  assert.deepEqual(parseQuickQuery('我在等公車'), { kind: 'bus', place: '' })
})

test('沒有關鍵字時不是查詢', () => {
  assert.equal(parseQuickQuery('你好'), null)
  assert.equal(parseQuickQuery('謝謝'), null)
  assert.equal(parseQuickQuery(''), null)
})

test('使用說明的觸發文字', () => {
  for (const text of [
    '說明',
    '使用說明',
    '怎麼用',
    '如何使用',
    '怎麼查？',
    'help',
    'HELP',
    '功能',
    '?',
    '？',
  ]) {
    assert.equal(isHelpRequest(text), true, text)
  }
  for (const text of ['說明書', '台北101 停車場', '307', '你好', '']) {
    assert.equal(isHelpRequest(text), false, text)
  }
})

test('機車停車場不會被當成汽車停車場', () => {
  assert.deepEqual(parseQuickQuery('西門町 機車停車場'), { kind: 'motor', place: '西門町' })
  assert.deepEqual(parseQuickQuery('台北101附近的機車停車位'), { kind: 'motor', place: '台北101' })
  assert.deepEqual(parseQuickQuery('板橋車站 機車位'), { kind: 'motor', place: '板橋車站' })
  assert.deepEqual(parseQuickQuery('我要停機車'), { kind: 'motor', place: '' })
  assert.deepEqual(parseQuickQuery('台北101 汽車停車場'), { kind: 'parking', place: '台北101' })
})
