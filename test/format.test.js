import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  altText,
  formatDistanceDrive,
  formatDistanceWalk,
  formatServiceTime,
  formatTime,
} from '../utils/format.js'

test('距離與步行時間；太遠就不顯示步行時間', () => {
  assert.equal(formatDistanceWalk(0.03), '30 公尺・步行約 1 分鐘')
  assert.equal(formatDistanceWalk(0.35), '350 公尺・步行約 4 分鐘')
  assert.equal(formatDistanceWalk(1), '1.0 公里・步行約 13 分鐘')
  assert.equal(formatDistanceWalk(3.5), '3.5 公里')
})

test('停車場的開車時間：從直線距離估算，最少 1 分鐘', () => {
  assert.equal(formatDistanceDrive(0.09), '90 公尺・開車約 1 分鐘')
  assert.equal(formatDistanceDrive(1.2), '1.2 公里・開車約 4 分鐘')
  assert.equal(formatDistanceDrive(3), '3.0 公里・開車約 9 分鐘')
  assert.equal(formatDistanceDrive(5), '5.0 公里・開車約 16 分鐘')
})

test('停車場營業時間的常見寫法', () => {
  assert.equal(formatServiceTime('00:00:00-23:59:59'), '24 小時')
  assert.equal(formatServiceTime('0~24時'), '24 小時')
  assert.equal(formatServiceTime('0~24時(其他詳如登記證所載)'), '24 小時')
  assert.equal(formatServiceTime('07:00:00-23:00:00'), '07:00～23:00')
  assert.equal(formatServiceTime('8~22時'), '08:00～22:00')
  assert.equal(formatServiceTime('9時30分~22時30分'), '09:30～22:30')
  assert.equal(formatServiceTime('18時至隔日6時'), '18:00～隔日 06:00')
  assert.equal(formatServiceTime('06:30:00-00:00:00'), '06:30～24:00')
  assert.equal(formatServiceTime('週一至週六07-2130'), '週一至週六07-2130')
  assert.equal(formatServiceTime(''), '')
  assert.equal(formatServiceTime(undefined), '')
  assert.ok(formatServiceTime('每'.repeat(50)).endsWith('…'))
})

test('時間用臺灣時區', () => {
  assert.equal(formatTime(Date.UTC(2026, 0, 1, 16, 5)), '00:05')
})

test('通知預覽文字最多 400 字', () => {
  assert.equal(altText('a'.repeat(500)).length, 400)
  assert.equal(altText('短'), '短')
})
