import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { addHealthCheck, healthStatus, keepAwake, keepAwakeUrl } from '../utils/keepAwake.js'
import { recordFailure, recordSuccess } from '../utils/sourceStatus.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// 等到條件成立（最多等 timeoutMs）；不用固定的等待時間，電腦忙的時候測試才不會偶爾失敗
const waitFor = async (check, timeoutMs = 2000) => {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`等了 ${timeoutMs} 毫秒條件仍不成立`)
    await sleep(5)
  }
}

test('在 Render 上才保持清醒，可以用 KEEP_AWAKE=false 關閉', () => {
  const url = 'https://hw-linebot.onrender.com'
  assert.equal(keepAwakeUrl({ RENDER_EXTERNAL_URL: url }), `${url}/health`)
  assert.equal(keepAwakeUrl({ RENDER_EXTERNAL_URL: `${url}/` }), `${url}/health`)
  assert.equal(keepAwakeUrl({}), null)
  assert.equal(keepAwakeUrl({ RENDER_EXTERNAL_URL: '' }), null)
  assert.equal(keepAwakeUrl({ RENDER_EXTERNAL_URL: url, KEEP_AWAKE: 'false' }), null)
  assert.equal(keepAwakeUrl({ RENDER_EXTERNAL_URL: url, KEEP_AWAKE: ' FALSE ' }), null)
  assert.equal(keepAwakeUrl({ RENDER_EXTERNAL_URL: url, KEEP_AWAKE: 'true' }), `${url}/health`)
})

test('健康檢查回傳部署的版本', () => {
  const status = healthStatus({ RENDER_GIT_COMMIT: 'd444dca0e9b9ff47b67249fb34eb15687f05724a' })
  assert.equal(status.ok, true)
  assert.equal(status.commit, 'd444dca')
  assert.ok(Number.isInteger(status.uptime))
  assert.equal(healthStatus({}).commit, null)
})

test('健康檢查列出各資料來源最近抓不抓得到', () => {
  // 2026-12-22 14:30:00（臺灣時間）
  const at = Date.UTC(2026, 11, 22, 6, 30, 0)
  recordSuccess('測試用的資料', at)
  recordFailure('測試用的資料', new Error('連線逾時'), at + 60 * 1000)
  assert.deepEqual(healthStatus({}).sources['測試用的資料'], {
    state: '抓不到',
    lastSuccess: '2026-12-22 14:30:00',
    lastError: { at: '2026-12-22 14:31:00', message: '連線逾時' },
  })
})

test('GET /health 回應 200，其他請求照樣交給原本的處理（LINE 的 webhook）', async () => {
  // 和 webhook 的伺服器（utils/webhook.js）一樣：只處理 POST /，其他回 404
  const webhook = []
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/') {
      webhook.push(req.url)
      res.statusCode = 200
      return res.end('{}')
    }
    res.statusCode = 404
    return res.end('Not found')
  })
  addHealthCheck(server, { RENDER_GIT_COMMIT: 'abcdef1234' })
  await new Promise((resolve) => server.listen(0, resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const health = await fetch(`${base}/health`)
    assert.equal(health.status, 200)
    const body = await health.json()
    assert.equal(body.ok, true)
    assert.equal(body.commit, 'abcdef1')
    assert.ok(Number.isInteger(body.uptime))
    assert.equal(typeof body.sources, 'object')
    assert.deepEqual(Object.keys(body.tdx).sort(), [
      'calls',
      'configured',
      'day',
      'limit',
      'pausedUntil',
      'units',
    ])
    assert.equal((await fetch(`${base}/health?from=monitor`)).status, 200)
    assert.equal((await fetch(`${base}/health`, { method: 'HEAD' })).status, 200)

    const line = await fetch(`${base}/`, { method: 'POST', body: '{"events":[]}' })
    assert.equal(line.status, 200)
    assert.deepEqual(webhook, ['/'])
    assert.equal((await fetch(`${base}/`)).status, 404)
    assert.equal((await fetch(`${base}/health`, { method: 'POST' })).status, 404)
  } finally {
    server.close()
  }
})

test('定時連線；連不到只記錄，不會拋出錯誤', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (calls.length === 2) throw new Error('連線逾時')
    return { ok: calls.length !== 3, status: 503 }
  }
  const timer = keepAwake('https://example.onrender.com/health', { intervalMs: 5, fetchImpl })
  await waitFor(() => calls.length >= 3)
  clearInterval(timer)
  assert.ok(calls.every((url) => url === 'https://example.onrender.com/health'))
  assert.equal(keepAwake(null), null)
})
