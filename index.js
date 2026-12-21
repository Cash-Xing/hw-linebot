import 'dotenv/config'
import linebot from 'linebot'
import commandParking from './commands/parking.js'
import commandBus from './commands/bus.js'
import { askLocation, askQueryType, takeLocationRequest } from './utils/locationRequest.js'

const bot = linebot({
  channelId: process.env.CHANNEL_ID,
  channelSecret: process.env.CHANNEL_SECRET,
  channelAccessToken: process.env.CHANNEL_ACCESS_TOKEN,
})

// linebot 套件在請求沒有 X-Line-Signature 標頭時會直接拋錯，讓整個伺服器停止
// 沒有簽章就當作驗證失敗，回應 400
const verify = bot.verify.bind(bot)
bot.verify = (rawBody, signature) => typeof signature === 'string' && verify(rawBody, signature)

bot.on('message', (event) => {
  if (event.message.type === 'text') {
    // 舊名稱「附近停車場」「附近公車」也接受，聊天紀錄裡舊的按鈕仍然可以用
    if (event.message.text === '查詢附近汽車停車場' || event.message.text === '附近停車場') {
      askLocation(event, 'parking', '請傳送你的位置，我幫你找附近的汽車停車場')
    } else if (event.message.text === '查詢附近公車' || event.message.text === '附近公車') {
      askLocation(event, 'bus', '請傳送你的位置，我幫你找附近的公車站牌')
    }
  } else if (event.message.type === 'location') {
    const request = takeLocationRequest(event.source.userId)
    if (request === 'parking') {
      commandParking(event)
    } else if (request === 'bus') {
      commandBus(event)
    } else {
      // 沒有先選擇查詢項目（或已逾時）就傳位置
      askQueryType(event)
    }
  }
})

bot.listen('/', process.env.PORT || 3000, () => {
  console.log('機器人啟動')
})
