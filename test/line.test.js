// 和 LINE 平台之間的處理：簽章驗證、回覆的訊息格式、LINE 回應錯誤時的原因、載入中動畫
import { after, mock, test } from 'node:test'
import http from 'node:http'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { HTTPFetchError, LineBotClient } from '@line/bot-sdk'
import { connectEvent, isFromLine, replyError, toMessages } from '../utils/line.js'

const SECRET = 'test-secret'
const sign = (body, secret = SECRET) => createHmac('sha256', secret).update(body).digest('base64')

// 假的 LINE API：記下送出的請求；fail 是要丟出的錯誤
const fakeClient = (fail = null) => {
  const calls = []
  const record = (name) => async (request) => {
    calls.push({ name, request })
    if (fail) throw fail
    return {}
  }
  return {
    calls,
    replyMessage: record('reply'),
    showLoadingAnimation: record('loading'),
  }
}
const lineError = (status, body) => {
  return new HTTPFetchError('Request failed', { status, statusText: '', headers: {}, body })
}

test('簽章正確才算是 LINE 送來的', () => {
  const body = JSON.stringify({ events: [] })
  assert.equal(isFromLine(body, sign(body), SECRET), true)
  assert.equal(isFromLine(Buffer.from(body), sign(body), SECRET), true)
  // 內容被改過、用別的 secret 簽、沒有簽章、簽章格式不對、沒有設定 secret
  assert.equal(isFromLine(`${body} `, sign(body), SECRET), false)
  assert.equal(isFromLine(body, sign(body, 'other'), SECRET), false)
  assert.equal(isFromLine(body, undefined, SECRET), false)
  assert.equal(isFromLine(body, ['a', 'b'], SECRET), false)
  assert.equal(isFromLine(body, '', SECRET), false)
  assert.equal(isFromLine(body, sign(body), ''), false)
})

test('回覆的內容：文字變成文字訊息，訊息物件照原樣', () => {
  const card = { type: 'flex', altText: '卡片', contents: {} }
  assert.deepEqual(toMessages('你好'), [{ type: 'text', text: '你好' }])
  assert.deepEqual(toMessages(card), [card])
  assert.deepEqual(toMessages(['說明', card]), [{ type: 'text', text: '說明' }, card])
})

test('回覆：用事件的回覆權杖送出', async () => {
  const client = fakeClient()
  const event = connectEvent({ replyToken: 'token-1', source: { type: 'user' } }, client)
  await event.reply(['說明', { type: 'sticker' }])
  assert.deepEqual(client.calls, [
    {
      name: 'reply',
      request: {
        replyToken: 'token-1',
        messages: [{ type: 'text', text: '說明' }, { type: 'sticker' }],
      },
    },
  ])
})

test('LINE 回應錯誤時拋出錯誤，並附上原因', async () => {
  const invalid = lineError(400, JSON.stringify({ message: 'Invalid reply token' }))
  const event = connectEvent({ replyToken: 'old', source: { type: 'user' } }, fakeClient(invalid))
  await assert.rejects(event.reply('hi'), /^Error: LINE 回覆失敗：Invalid reply token$/)

  const details = lineError(
    400,
    JSON.stringify({
      message: 'The request body has 1 error(s)',
      details: [{ message: 'must be specified', property: 'messages[0].text' }],
    }),
  )
  assert.equal(
    replyError(details).message,
    'LINE 回覆失敗：The request body has 1 error(s)（messages[0].text must be specified）',
  )
  // 回應不是 JSON 時只顯示狀態碼；連不上這類錯誤照原樣
  assert.equal(replyError(lineError(502, 'Bad Gateway')).message, 'LINE 回覆失敗：HTTP 502')
  const network = new TypeError('fetch failed')
  assert.equal(replyError(network), network)
})

test('載入中動畫：只在一對一聊天顯示，失敗也不影響查詢', async () => {
  const client = fakeClient()
  await connectEvent({ source: { type: 'user', userId: 'U1' } }, client).showLoading()
  await connectEvent({ source: { type: 'group', userId: 'U1' } }, client).showLoading()
  assert.deepEqual(client.calls, [
    { name: 'loading', request: { chatId: 'U1', loadingSeconds: 60 } },
  ])

  const error = mock.method(console, 'error', () => {})
  const failing = connectEvent(
    { source: { type: 'user', userId: 'U1' } },
    fakeClient(lineError(429, '')),
  )
  await failing.showLoading()
  assert.deepEqual(error.mock.calls[0].arguments, ['載入中動畫顯示失敗', 429])
  error.mock.restore()
})

// 用真的 SDK 連到本機假的 LINE API：確認送出的網址、權杖與內容，以及錯誤回應的處理
test('真的 SDK：回覆與載入中動畫送到 LINE API 的內容，錯誤時附上原因', async () => {
  const requests = []
  const api = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      requests.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(body) })
      const expired = req.url === '/v2/bot/message/reply' && JSON.parse(body).replyToken === 'old'
      res.statusCode = expired ? 400 : 200
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(expired ? { message: 'Invalid reply token' } : {}))
    })
  })
  await new Promise((resolve) => api.listen(0, resolve))
  after(() => api.close())
  const client = LineBotClient.fromChannelAccessToken({
    channelAccessToken: 'test-token',
    apiBaseURL: `http://127.0.0.1:${api.address().port}`,
  })

  const event = connectEvent(
    { replyToken: 'token-1', source: { type: 'user', userId: 'U1' } },
    client,
  )
  await event.showLoading()
  await event.reply('你好')
  assert.deepEqual(requests, [
    {
      path: '/v2/bot/chat/loading/start',
      auth: 'Bearer test-token',
      body: { chatId: 'U1', loadingSeconds: 60 },
    },
    {
      path: '/v2/bot/message/reply',
      auth: 'Bearer test-token',
      body: { replyToken: 'token-1', messages: [{ type: 'text', text: '你好' }] },
    },
  ])

  const expired = connectEvent({ replyToken: 'old', source: { type: 'user' } }, client)
  await assert.rejects(expired.reply('你好'), /^Error: LINE 回覆失敗：Invalid reply token$/)
})
