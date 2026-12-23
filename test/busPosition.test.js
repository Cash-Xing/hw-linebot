import { test } from 'node:test'
import assert from 'node:assert/strict'
import { etaText, headlineOf, hintOf, markBuses, todayTimes } from '../utils/busPosition.js'

const LAST_BUS = { text: '末班已過', order: 2 }

test('到站時間的文字', () => {
  assert.equal(etaText(30), '進站中')
  assert.equal(etaText(300), '5 分鐘')
})

test('白話提示：人在站牌旁時，只看公車還有多久', () => {
  assert.equal(hintOf(30, 0.05), '準備上車')
  assert.equal(hintOf(180, 0.05), '快到了')
  assert.equal(hintOf(600, 0.05), '再等一下')
  assert.equal(hintOf(1200, 0.05), '可以先坐一下')
})

test('白話提示：站牌比較遠時，扣掉走過去的時間', () => {
  // 400 公尺，步行約 5 分鐘
  assert.equal(hintOf(180, 0.4), '可能趕不上')
  assert.equal(hintOf(480, 0.4), '現在出發')
  assert.equal(hintOf(1200, 0.4), '不用急')
})

test('從各站的到站時間推算公車位置與還有幾站', () => {
  // 第 0 站 9 分（後面那班車），第 1、2 站 2、4 分：有一班車正開往第 1 站
  const rows = markBuses([{ seconds: 540 }, { seconds: 120 }, { seconds: 240 }, { seconds: 360 }])
  assert.deepEqual(
    rows.map((row) => row.hasBus),
    [true, true, false, false],
  )
  // 使用者在第 3 站：車在第 0～1 站之間，還有 3 站
  assert.equal(headlineOf(rows, 3), '下一班約 6 分鐘到，還有 3 站')
})

test('進站中的車算在那一站', () => {
  const rows = markBuses([{ seconds: 30 }, { seconds: 150 }])
  assert.equal(headlineOf(rows, 1), '下一班約 3 分鐘到，還有 1 站')
  assert.equal(headlineOf(rows, 0), '下一班進站中')
})

test('沒有車在路上時說明狀態', () => {
  const rows = markBuses([{ status: LAST_BUS }, { status: LAST_BUS }])
  assert.equal(headlineOf(rows, 1), '這站目前末班已過')
  assert.equal(headlineOf(markBuses([{}]), 0), '目前沒有車在路上')
})

test('首末班時間：週末用假日的時刻，返程用 back', () => {
  const times = {
    weekday: { go: ['0525', '2230'], back: ['0600', '2300'] },
    holiday: { go: ['0600', '2200'], back: ['', ''] },
  }
  // 2026-12-21 是星期一、12-26 是星期六（臺灣時間）
  const monday = new Date('2026-12-21T09:00:00+08:00')
  const saturday = new Date('2026-12-26T09:00:00+08:00')
  assert.deepEqual(todayTimes(times, '0', monday), { first: '05:25', last: '22:30', label: '平日' })
  assert.deepEqual(todayTimes(times, '1', monday), { first: '06:00', last: '23:00', label: '平日' })
  assert.deepEqual(todayTimes(times, '0', saturday), {
    first: '06:00',
    last: '22:00',
    label: '假日',
  })
  assert.equal(todayTimes(times, '1', saturday), null)
  assert.equal(todayTimes(undefined, '0', monday), null)
})
