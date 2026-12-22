import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openState, parseServiceTime } from '../utils/serviceTime.js'

// 臺灣時間（UTC+8）的某個時刻
const taipei = (hour, minute = 0) => new Date(Date.UTC(2026, 11, 22, hour - 8, minute))

test('解析每天固定時段的營業時間', () => {
  assert.deepEqual(parseServiceTime('07:00:00-23:00:00'), { open: 420, close: 1380 })
  assert.deepEqual(parseServiceTime('8~22時'), { open: 480, close: 1320 })
  assert.deepEqual(parseServiceTime('9時30分~22時30分'), { open: 570, close: 1350 })
  assert.deepEqual(parseServiceTime('7:00至23:00'), { open: 420, close: 1380 })
  assert.deepEqual(parseServiceTime('6時至24時'), { open: 360, close: 1440 })
  assert.deepEqual(parseServiceTime('09:00 :00-17:00:00'), { open: 540, close: 1020 })
  // 括號裡的補充說明不影響
  assert.deepEqual(parseServiceTime('6時至24時(春節假期比照政府規定之放假日數停止開放)'), {
    open: 360,
    close: 1440,
  })
})

test('營業到隔天、營業到午夜', () => {
  assert.deepEqual(parseServiceTime('18時至隔日6時'), { open: 1080, close: 360 })
  assert.deepEqual(parseServiceTime('8時30分至隔日凌晨3時'), { open: 510, close: 180 })
  assert.deepEqual(parseServiceTime('10:30:00-00:30:00'), { open: 630, close: 30 })
  assert.deepEqual(parseServiceTime('06:30:00-00:00:00'), { open: 390, close: 1440 })
})

test('24 小時', () => {
  for (const text of ['00:00:00-23:59:59', '0~24時', '0~24時(其他詳如登記證所載)', '24小時']) {
    assert.deepEqual(parseServiceTime(text), { allDay: true }, text)
  }
})

test('有星期、平日假日、收費時段等條件的寫法不判斷', () => {
  for (const text of [
    '週一至週六 7時至20時',
    '收費日：星期一至星期六，收費時間：07-20',
    '平日8~17時、例假日8~19時',
    '臨停：7時至23時；月租：24小時',
    '上午7時~下午23時，現場採24小收費非營業時段停放仍予記計費',
    '週一至週六07-2130',
    '8~8時',
    '25~26時',
    '',
    undefined,
  ]) {
    assert.equal(parseServiceTime(text), null, text)
  }
})

test('現在有沒有營業（臺灣時間）', () => {
  assert.deepEqual(openState('07:00:00-23:00:00', taipei(12)), {
    state: 'open',
    opensAt: '07:00',
    closesAt: '23:00',
  })
  assert.equal(openState('07:00:00-23:00:00', taipei(22, 40)).state, 'closing')
  assert.equal(openState('07:00:00-23:00:00', taipei(23)).state, 'closed')
  assert.equal(openState('07:00:00-23:00:00', taipei(6, 59)).state, 'closed')
  assert.equal(openState('07:00:00-23:00:00', taipei(7)).state, 'open')
})

test('營業到隔天的停車場', () => {
  assert.equal(openState('18時至隔日6時', taipei(23)).state, 'open')
  assert.equal(openState('18時至隔日6時', taipei(2)).state, 'open')
  assert.equal(openState('18時至隔日6時', taipei(5, 45)).state, 'closing')
  assert.equal(openState('18時至隔日6時', taipei(12)).state, 'closed')
  assert.equal(openState('6時至24時', taipei(23, 50)).state, 'closing')
})

test('24 小時或看不懂的寫法不顯示營業狀態', () => {
  assert.equal(openState('0~24時', taipei(3)), null)
  assert.equal(openState('週一至週六 7時至20時', taipei(3)), null)
  assert.equal(openState('', taipei(3)), null)
})
