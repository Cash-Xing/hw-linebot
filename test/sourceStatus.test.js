// 資料來源的狀態（GET /health）：最近一次成功、失敗的時間與原因
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cached } from '../utils/cached.js'
import {
  recordFailure,
  recordFreshness,
  recordSuccess,
  registerSource,
  sourceStatus,
  taipeiTime,
} from '../utils/sourceStatus.js'

// 2026-12-22 14:30:00（臺灣時間）
const AT = Date.UTC(2026, 11, 22, 6, 30, 0)
const MINUTE = 60 * 1000

test('時間用臺灣時間顯示', () => {
  assert.equal(taipeiTime(AT), '2026-12-22 14:30:00')
  // 跨日：UTC 16:00 是臺灣隔天 00:00
  assert.equal(taipeiTime(Date.UTC(2026, 11, 31, 16, 0, 5)), '2027-01-01 00:00:05')
})

test('狀態：還沒抓過 → 正常 → 抓不到 → 恢復正常（仍然留著最近一次的錯誤）', () => {
  const name = '狀態測試'
  registerSource(name)
  assert.deepEqual(sourceStatus()[name], { state: '還沒抓過', lastSuccess: null })

  recordSuccess(name, AT)
  assert.deepEqual(sourceStatus()[name], { state: '正常', lastSuccess: '2026-12-22 14:30:00' })

  recordFailure(name, new Error('Request failed with status code 503'), AT + MINUTE)
  assert.deepEqual(sourceStatus()[name], {
    state: '抓不到',
    lastSuccess: '2026-12-22 14:30:00',
    lastError: { at: '2026-12-22 14:31:00', message: 'Request failed with status code 503' },
  })

  recordSuccess(name, AT + 2 * MINUTE)
  assert.equal(sourceStatus()[name].state, '正常')
  assert.equal(sourceStatus()[name].lastError.at, '2026-12-22 14:31:00')
})

test('從來沒成功過、只有失敗：抓不到；錯誤訊息太長時截斷', () => {
  recordFailure('只有失敗', new Error('x'.repeat(500)), AT)
  const status = sourceStatus()['只有失敗']
  assert.equal(status.state, '抓不到')
  assert.equal(status.lastSuccess, null)
  assert.equal(status.lastError.message.length, 200)
  // 不是 Error 的錯誤也記得下來
  recordFailure('奇怪的錯誤', 'timeout', AT)
  assert.equal(sourceStatus()['奇怪的錯誤'].lastError.message, 'timeout')
})

test('cached：有 label 的抓取會記下成功與失敗，沒有 label 的不列出', async () => {
  const label = '快取測試的資料'
  // 同一個資料來源，一個抓得到、一個抓不到（分開建立，才不會改用前一次的舊資料）
  const ok = cached(async () => 'ok', 60 * 1000, { label })
  const broken = cached(
    async () => {
      throw new Error('連線逾時')
    },
    60 * 1000,
    { label },
  )
  assert.equal(sourceStatus()[label].state, '還沒抓過')
  await ok()
  assert.equal(sourceStatus()[label].state, '正常')
  await assert.rejects(broken(), /連線逾時/)
  assert.equal(sourceStatus()[label].state, '抓不到')
  assert.equal(sourceStatus()[label].lastError.message, '連線逾時')

  const before = Object.keys(sourceStatus()).length
  await cached(async () => 'ok', 60 * 1000)()
  assert.equal(Object.keys(sourceStatus()).length, before)
})

test('抓得到但停在舊資料：沒有更新；抓不到時仍然先顯示抓不到；恢復更新就正常', () => {
  const name = '沒有更新測試'
  recordSuccess(name, AT)
  recordFreshness(name, 'checking', AT)
  assert.deepEqual(sourceStatus()[name], { state: '確認中', lastSuccess: '2026-12-22 14:30:00' })
  recordFreshness(name, 'frozen', AT - 40 * MINUTE)
  assert.deepEqual(sourceStatus()[name], {
    state: '沒有更新',
    lastSuccess: '2026-12-22 14:30:00',
    unchangedSince: '2026-12-22 13:50:00',
  })
  recordFailure(name, new Error('連線逾時'), AT + MINUTE)
  assert.equal(sourceStatus()[name].state, '抓不到')
  recordSuccess(name, AT + 2 * MINUTE)
  assert.equal(sourceStatus()[name].state, '沒有更新')
  recordFreshness(name, 'fresh', AT + 2 * MINUTE)
  assert.equal(sourceStatus()[name].state, '正常')
  assert.equal(sourceStatus()[name].unchangedSince, undefined)
})
