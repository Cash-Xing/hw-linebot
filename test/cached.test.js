import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { cached } from '../utils/cached.js'

// 用可以控制的時間測試
const realNow = Date.now
let now = 1_000_000
Date.now = () => now
afterEach(() => {
  now = 1_000_000
})
process.on('exit', () => {
  Date.now = realNow
})

// 回傳的 load 會記錄呼叫次數；results 依序是每次的結果（Error 代表失敗）
const loader = (...results) => {
  const load = async () => {
    const result = results[Math.min(load.calls, results.length - 1)]
    load.calls++
    if (result instanceof Error) throw result
    return result
  }
  load.calls = 0
  return load
}
const silence = (t) => t.mock.method(console, 'error', () => {})

test('同時來的查詢共用同一次抓取，過期後重新抓', async () => {
  const load = loader('a', 'b')
  const get = cached(load, 1000)
  assert.deepEqual(await Promise.all([get(), get()]), ['a', 'a'])
  assert.equal(load.calls, 1)
  now += 500
  assert.equal(await get(), 'a')
  now += 1000
  assert.equal(await get(), 'b')
  assert.equal(load.calls, 2)
})

test('沒有選項時，失敗不快取，下次查詢再抓', async () => {
  const load = loader(new Error('壞了'), 'ok')
  const get = cached(load, 1000)
  await assert.rejects(get(), /壞了/)
  assert.equal(await get(), 'ok')
})

test('background：過期後先回傳舊資料，在背景更新；更新失敗時一直用舊資料', async (t) => {
  silence(t)
  const load = loader('舊', '新', new Error('連不上'))
  const get = cached(load, 1000, { background: true })
  assert.equal(await get(), '舊')
  now += 2000
  assert.equal(await get(), '舊')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(await get(), '新')
  now += 2000
  assert.equal(await get(), '新')
  await new Promise((resolve) => setImmediate(resolve))
  now += 60 * 60 * 1000
  assert.equal(await get(), '新')
})

test('staleMs：重新抓取失敗時，只沿用夠新的舊資料', async (t) => {
  silence(t)
  const load = loader('舊', new Error('連不上'))
  const get = cached(load, 1000, { staleMs: 10_000 })
  assert.equal(await get(), '舊')
  now += 5000
  assert.equal(await get(), '舊')
  now += 10_000
  await assert.rejects(get(), /連不上/)
})

test('retryMs：失敗後這段時間內不再重抓', async () => {
  const load = loader(new Error('連不上'), 'ok')
  const get = cached(load, 1000, { retryMs: 60_000 })
  await assert.rejects(get(), /連不上/)
  now += 30_000
  await assert.rejects(get(), /連不上/)
  assert.equal(load.calls, 1)
  now += 31_000
  assert.equal(await get(), 'ok')
  assert.equal(load.calls, 2)
})
