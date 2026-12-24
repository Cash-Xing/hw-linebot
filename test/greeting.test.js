import { test } from 'node:test'
import assert from 'node:assert/strict'
import templateGreeting from '../templates/greeting.js'

test('打招呼：介紹能查什麼，附上查詢按鈕', () => {
  const hello = templateGreeting('hello')
  assert.match(hello.text, /^你好！/)
  assert.match(templateGreeting('morning').text, /^早安！/)
  const labels = hello.quickReply.items.map((item) => item.action.label)
  assert.deepEqual(labels, [
    '查詢附近汽車停車場',
    '查詢附近機車停車場',
    '查詢附近公車',
    '查詢天氣',
    '使用說明',
  ])
  for (const item of hello.quickReply.items) {
    // 按鈕送出的文字就是按鈕上的字，而且不超過 LINE 的 20 字限制
    assert.equal(item.action.text, item.action.label)
    assert.ok(item.action.label.length <= 20)
  }
})

test('道謝、晚安、道別：只回一句話', () => {
  for (const type of ['thanks', 'night', 'bye']) {
    const reply = templateGreeting(type)
    assert.equal(reply.type, 'text')
    assert.equal(reply.quickReply, undefined)
    assert.ok(reply.text.length > 0)
  }
})
