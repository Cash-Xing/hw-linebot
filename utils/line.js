// 和 LINE 平台之間的處理（LINE 官方的 @line/bot-sdk）：驗證 webhook 的簽章、回覆訊息、顯示載入中動畫
import { HTTPFetchError, LineBotClient, validateSignature } from '@line/bot-sdk'

export const createClient = (channelAccessToken = process.env.CHANNEL_ACCESS_TOKEN ?? '') => {
  return LineBotClient.fromChannelAccessToken({ channelAccessToken })
}

// 確認請求真的是 LINE 送來的：用 Channel secret 算出的簽章要和 X-Line-Signature 標頭相同
// 沒有簽章（例如有人直接連這個網址）或簽章格式不對都當作驗證失敗
export const isFromLine = (rawBody, signature, channelSecret = process.env.CHANNEL_SECRET) => {
  if (typeof signature !== 'string' || !signature || !channelSecret) return false
  try {
    return validateSignature(rawBody, channelSecret, signature)
  } catch {
    return false
  }
}

// 回覆的內容可以是一段文字、一則訊息，或它們組成的陣列（一次最多 5 則）
export const toMessages = (message) => {
  return [].concat(message).map((item) => {
    return typeof item === 'string' ? { type: 'text', text: item } : item
  })
}

// LINE 回應錯誤時（例如回覆期限已過、卡片格式不對），整理成看得懂原因的錯誤
// 例如「LINE 回覆失敗：The request body has 1 error(s)（messages[0].text must be specified）」
export const replyError = (error) => {
  if (!(error instanceof HTTPFetchError)) return error
  let body = {}
  try {
    body = JSON.parse(error.body) ?? {}
  } catch {
    // 回應不是 JSON：只顯示狀態碼
  }
  const details = (Array.isArray(body.details) ? body.details : [])
    .map((detail) => [detail.property, detail.message].filter(Boolean).join(' '))
    .join('；')
  const reason = typeof body.message === 'string' ? body.message : `HTTP ${error.status}`
  return new Error(`LINE 回覆失敗：${reason}${details ? `（${details}）` : ''}`)
}

// 收到的事件加上 reply（回覆）與 showLoading（顯示載入中動畫）
// reply 在 LINE 回應錯誤時拋出錯誤：才記錄得到原因，也能改回覆一段文字（卡片格式不對時，回覆權杖還沒用掉）
export const connectEvent = (event, client) => {
  event.reply = (message) => {
    return client
      .replyMessage({ replyToken: event.replyToken, messages: toMessages(message) })
      .catch((error) => {
        throw replyError(error)
      })
  }
  // 載入中動畫：機器人回覆後就會自動消失；只能用在一對一聊天，顯示失敗不影響查詢
  // 秒數只能是 5～60 之間 5 的倍數；公車到站資料更新中時最多會等 40 秒，所以設 60 秒
  event.showLoading = async () => {
    if (event.source?.type !== 'user') return
    try {
      await client.showLoadingAnimation({ chatId: event.source.userId, loadingSeconds: 60 })
    } catch (error) {
      console.error('載入中動畫顯示失敗', error.status ?? error.message)
    }
  }
  return event
}
