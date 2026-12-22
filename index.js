// 啟動機器人：接收 LINE 的 webhook，事件交給 router.js 分派；另外預先載入資料、保持清醒
import 'dotenv/config'
import { handleEvent } from './router.js'
import { connectEvent, createClient } from './utils/line.js'
import { createWebhookServer } from './utils/webhook.js'
import { prefetchParking, TREND_POLL_MS } from './sources/parkingOpenData.js'
import { prefetchBus } from './sources/busOpenData.js'
import { addHealthCheck, keepAwake, keepAwakeUrl } from './utils/keepAwake.js'
import { warmUpTdx } from './utils/tdx.js'

for (const name of ['CHANNEL_SECRET', 'CHANNEL_ACCESS_TOKEN']) {
  if (!process.env[name]) console.error(`沒有設定環境變數 ${name}，機器人收不到或回覆不了訊息`)
}

// 漏掉處理的錯誤只記錄下來，不讓整個機器人停止（重新啟動會清掉記憶體裡的資料）
process.on('unhandledRejection', (error) => console.error('沒有處理到的錯誤', error))

const client = createClient()
const server = createWebhookServer({
  channelSecret: process.env.CHANNEL_SECRET,
  onEvent: (event) => handleEvent(connectEvent(event, client)),
})

// 伺服器啟動時（例如部署新版本、Render 休眠後被喚醒）先抓好即時資料：
// 使用者按「用上次的位置」「重新整理」這類不用先輸入指令的按鈕時，第一次查詢不用等抓資料
const warmUp = async () => {
  const started = Date.now()
  await Promise.all([prefetchParking(), prefetchBus(), warmUpTdx()])
  console.log(`即時資料預先載入完成（${((Date.now() - started) / 1000).toFixed(1)} 秒）`)
}

server.listen(process.env.PORT || 3000, () => {
  console.log('機器人啟動')
  warmUp()
  // 伺服器醒著時定時抓雙北的剩餘車位，累積「N 分鐘內少了幾格」的空位變化
  // （這是往外抓資料，不會讓 Render 保持清醒；保持清醒靠下面的 keepAwake）
  setInterval(() => prefetchParking(), TREND_POLL_MS).unref()
})
// GET /health：確認伺服器醒著、部署的是哪個版本；在 Render 上每 10 分鐘連一次自己，不讓免費方案休眠
addHealthCheck(server)
keepAwake(keepAwakeUrl())
