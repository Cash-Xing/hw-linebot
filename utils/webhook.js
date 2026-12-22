// 接收 LINE 的 webhook：LINE Developers 設定的 Webhook URL 是伺服器的根目錄（POST /）
// 驗證簽章後馬上回應 200，事件在背景處理：LINE 等待回應的時間很短，查詢跑完再用回覆權杖回覆
// 其他網址都回 404（GET /health 另外由 utils/keepAwake.js 加在前面）
import http from 'node:http'
import { isFromLine } from './line.js'

// LINE 一次送來的事件不多，請求內容超過這個大小就不是 LINE 送來的
const MAX_BODY_BYTES = 1024 * 1024

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
  res.statusCode = status
  res.setHeader('Content-Type', type)
  res.end(body)
}

// onEvent(event) 處理每一個事件；回傳的 Promise 失敗時只記錄錯誤
export const createWebhookServer = ({ channelSecret, onEvent, path = '/' }) => {
  return http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url?.split('?')[0] !== path) {
      send(res, 404, 'Not found')
      return
    }
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) tooLarge = true
      else chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) {
        send(res, 413, 'Payload too large')
        return
      }
      const rawBody = Buffer.concat(chunks)
      if (!isFromLine(rawBody, req.headers['x-line-signature'], channelSecret)) {
        send(res, 400, 'Bad request')
        return
      }
      let events
      try {
        events = JSON.parse(rawBody.toString('utf8')).events
      } catch {
        send(res, 400, 'Bad request')
        return
      }
      send(res, 200, '{}', 'application/json')
      // 在 LINE Developers 按「Verify」時送來的是沒有事件的請求，回應 200 就好
      for (const event of Array.isArray(events) ? events : []) {
        setImmediate(() => {
          Promise.resolve()
            .then(() => onEvent(event))
            .catch((error) => console.error('事件處理失敗', error))
        })
      }
    })
    req.on('error', (error) => console.error('接收 webhook 失敗', error.message))
  })
}
