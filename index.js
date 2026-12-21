import 'dotenv/config'
import linebot from 'linebot'
import commandParking, { prefetchParking } from './commands/parking.js'
import commandBus, { prefetchBus } from './commands/bus.js'
import {
  askLocation,
  askQueryType,
  rememberLocation,
  takeLocationRequest,
} from './utils/locationRequest.js'
import { parseRefresh } from './utils/refresh.js'
import { showLoading } from './utils/loading.js'

const bot = linebot({
  channelId: process.env.CHANNEL_ID,
  channelSecret: process.env.CHANNEL_SECRET,
  channelAccessToken: process.env.CHANNEL_ACCESS_TOKEN,
})

// linebot 套件在請求沒有 X-Line-Signature 標頭時會直接拋錯，讓整個伺服器停止
// 沒有簽章就當作驗證失敗，回應 400
const verify = bot.verify.bind(bot)
bot.verify = (rawBody, signature) => typeof signature === 'string' && verify(rawBody, signature)

const commands = { parking: commandParking, bus: commandBus }

// 先顯示載入中動畫、記住這次的位置，再查詢
const runQuery = (event, kind, location) => {
  showLoading(event)
  rememberLocation(event.source.userId, location)
  commands[kind](event, location)
}

bot.on('message', (event) => {
  if (event.message.type === 'text') {
    // 舊名稱「附近停車場」「附近公車」也接受，聊天紀錄裡舊的按鈕仍然可以用
    if (event.message.text === '查詢附近汽車停車場' || event.message.text === '附近停車場') {
      askLocation(event, 'parking', '請傳送你的位置，我幫你找附近的汽車停車場')
      // 使用者在地圖上選位置的這段時間，先在背景抓即時資料，回覆會比較快
      prefetchParking()
    } else if (event.message.text === '查詢附近公車' || event.message.text === '附近公車') {
      askLocation(event, 'bus', '請傳送你的位置，我幫你找附近的公車站牌')
      prefetchBus()
    }
  } else if (event.message.type === 'location') {
    const request = takeLocationRequest(event.source.userId)
    if (request) {
      const { latitude, longitude } = event.message
      runQuery(event, request, { latitude, longitude })
    } else {
      // 沒有先選擇查詢項目（或已逾時）就傳位置
      askQueryType(event)
    }
  }
})

// 卡片的「重新整理」與「用上次的位置」按鈕：資料裡帶著查詢的位置，不用再傳一次位置
bot.on('postback', (event) => {
  const refresh = parseRefresh(event.postback.data)
  if (refresh) runQuery(event, refresh.action, refresh.location)
})

bot.listen('/', process.env.PORT || 3000, () => {
  console.log('機器人啟動')
})
