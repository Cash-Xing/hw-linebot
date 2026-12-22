// 接收 LINE 的 webhook：簽章正確才處理事件，馬上回應 200；其他網址回 404
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createWebhookServer } from '../utils/webhook.js'

const SECRET = 'test-secret'
const sign = (body) => createHmac('sha256', SECRET).update(body).digest('base64')

const received = []
let waiting = null
const server = createWebhookServer({
  channelSecret: SECRET,
  onEvent: (event) => {
    received.push(event)
    waiting?.()
  },
})
await new Promise((resolve) => server.listen(0, resolve))
after(() => server.close())
const base = `http://127.0.0.1:${server.address().port}`

const post = (body, { signature = sign(body), path = '/' } = {}) => {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(signature ? { 'X-Line-Signature': signature } : {}),
    },
    body,
  })
}

test('簽章正確：回應 200，每個事件交給 onEvent', async () => {
  const events = [
    { type: 'message', message: { type: 'text', text: '附近公車' } },
    { type: 'follow' },
  ]
  const body = JSON.stringify({ destination: 'U0', events })
  const done = new Promise((resolve) => {
    waiting = () => received.length === 2 && resolve()
  })
  const response = await post(body)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), '{}')
  await done
  assert.deepEqual(received, events)
})

test('LINE Developers 的「Verify」：沒有事件，回應 200', async () => {
  received.length = 0
  const response = await post(JSON.stringify({ destination: 'U0', events: [] }))
  assert.equal(response.status, 200)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(received, [])
})

test('簽章不對、沒有簽章、內容不是 JSON：回應 400，不處理事件', async () => {
  received.length = 0
  const body = JSON.stringify({ events: [{ type: 'follow' }] })
  assert.equal((await post(body, { signature: sign('其他內容') })).status, 400)
  assert.equal((await post(body, { signature: null })).status, 400)
  assert.equal((await post('不是 JSON')).status, 400)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(received, [])
})

test('其他網址與方法回 404；內容太大回 413', async () => {
  const body = JSON.stringify({ events: [] })
  assert.equal((await post(body, { path: '/other' })).status, 404)
  assert.equal((await fetch(base)).status, 404)
  const large = JSON.stringify({ events: [], padding: 'x'.repeat(1024 * 1024) })
  assert.equal((await post(large)).status, 413)
})
