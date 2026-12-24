import { test } from 'node:test'
import assert from 'node:assert/strict'
import { templatePlaceChoice, templateUnknown } from '../templates/fallback.js'
import { parseQuickQuery } from '../utils/quickQuery.js'
import { parseRouteQuery } from '../utils/routeQuery.js'

test('只打地名：問要查什麼，按鈕送出的句子會查那個地名', () => {
  for (const place of ['台北101', '台北 101', '信義路五段', '新光三越 信義店']) {
    const reply = templatePlaceChoice(place)
    assert.equal(reply.text, `要查「${place}」附近的什麼？`)
    const kinds = reply.quickReply.items.map((item) => {
      const { label, text } = item.action
      assert.ok(label.length <= 20)
      // 不會被當成公車路線查詢，地名也不會被改掉
      assert.equal(parseRouteQuery(text), null, text)
      const query = parseQuickQuery(text)
      assert.equal(query.place, place, text)
      return query.kind
    })
    assert.deepEqual(kinds, ['parking', 'motor', 'bus', 'weather'])
  }
})

test('看不懂的文字：說明能查什麼，附上查詢按鈕', () => {
  const reply = templateUnknown()
  assert.match(reply.text, /停車場和公車，還有世界各地的天氣/)
  const labels = reply.quickReply.items.map((item) => item.action.label)
  assert.deepEqual(labels, [
    '查詢附近汽車停車場',
    '查詢附近機車停車場',
    '查詢附近公車',
    '查詢天氣',
    '使用說明',
  ])
})
