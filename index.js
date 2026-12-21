import 'dotenv/config'
import linebot from 'linebot'
import commandParking, { prefetchParking } from './commands/parking.js'
import commandBus, { prefetchBus } from './commands/bus.js'
import commandStreet from './commands/street.js'
import commandRoute from './commands/route.js'
import {
  askLocation,
  askQueryType,
  peekLocationRequest,
  rememberLocation,
  takeLocationRequest,
} from './utils/locationRequest.js'
import { parseRefresh, parseRoute } from './utils/refresh.js'
import { detectCity, warmUpTdx } from './utils/tdx.js'
import { showLoading } from './utils/loading.js'
import { geocode, MAX_QUERY_LENGTH, OSM_ATTRIBUTION } from './utils/geocode.js'
import { parseQuickQuery } from './utils/quickQuery.js'

const bot = linebot({
  channelId: process.env.CHANNEL_ID,
  channelSecret: process.env.CHANNEL_SECRET,
  channelAccessToken: process.env.CHANNEL_ACCESS_TOKEN,
})

// linebot 套件在請求沒有 X-Line-Signature 標頭時會直接拋錯，讓整個伺服器停止
// 沒有簽章就當作驗證失敗，回應 400
const verify = bot.verify.bind(bot)
bot.verify = (rawBody, signature) => typeof signature === 'string' && verify(rawBody, signature)

const commands = { parking: commandParking, bus: commandBus, street: commandStreet }
const prompts = {
  parking: '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的汽車停車場',
  bus: '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的公車站牌',
  street: '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的路邊停車格',
}
const prefetch = { parking: prefetchParking, bus: prefetchBus, street: () => {} }

// 先顯示載入中動畫、記住這次的位置，再查詢
// note 是要放在查詢結果前面的說明文字（用地名查詢時，說明找到的是哪個地點）
const runQuery = (event, kind, location, note) => {
  showLoading(event)
  rememberLocation(event.source.userId, location)
  const target = note
    ? { ...event, reply: (message) => event.reply([note, ...[].concat(message)]) }
    : event
  commands[kind](target, location)
}

// 使用者在等待傳位置時輸入文字，當作地名查詢
const searchPlace = async (event, kind, text) => {
  if (text.length > MAX_QUERY_LENGTH) {
    await askLocation(
      event,
      kind,
      `地名太長了，請輸入 ${MAX_QUERY_LENGTH} 字以內的地名，或傳送你的位置`,
    )
    return
  }
  showLoading(event)
  try {
    const place = await geocode(text)
    if (!place) {
      await askLocation(
        event,
        kind,
        `找不到「${text}」，請換個說法（例如：車站、地標、路名），或傳送你的位置`,
      )
      return
    }
    takeLocationRequest(event.source.userId)
    const { latitude, longitude, label, city } = place
    runQuery(
      event,
      kind,
      { latitude, longitude, city },
      `以「${label}」附近查詢\n${OSM_ATTRIBUTION}`,
    )
  } catch (error) {
    // 地名查詢服務出錯或暫停使用時，仍然可以傳送位置查詢
    console.error('地名查詢失敗', error.response?.status ?? error.message)
    await askLocation(event, kind, '地名查詢暫時無法使用，請傳送你的位置').catch(() => {})
  }
}

bot.on('message', (event) => {
  if (event.message.type === 'text') {
    // 舊名稱「附近停車場」「附近公車」也接受，聊天紀錄裡舊的按鈕仍然可以用
    const text = event.message.text.trim()
    if (text === '查詢附近汽車停車場' || text === '附近停車場') {
      askLocation(event, 'parking', prompts.parking)
      // 使用者在地圖上選位置的這段時間，先在背景抓即時資料，回覆會比較快
      prefetchParking()
    } else if (text === '查詢附近公車' || text === '附近公車') {
      askLocation(event, 'bus', prompts.bus)
      prefetchBus()
    } else if (text) {
      // 一句話查詢，例如「台北101 停車場」；只有關鍵字（例如「公車」）時請使用者傳位置
      const quick = parseQuickQuery(text)
      if (quick?.place) {
        takeLocationRequest(event.source.userId)
        searchPlace(event, quick.kind, quick.place)
        return
      }
      if (quick) {
        askLocation(event, quick.kind, prompts[quick.kind])
        prefetch[quick.kind]()
        return
      }
      // 輸入查詢指令後打的字當作地名；沒有在等待傳位置時不理會
      const kind = peekLocationRequest(event.source.userId)
      if (kind) searchPlace(event, kind, text)
    }
  } else if (event.message.type === 'location') {
    const request = takeLocationRequest(event.source.userId)
    if (request) {
      // 從位置訊息的地址判斷縣市，雙北以外要改查 TDX 的資料
      const { latitude, longitude, address } = event.message
      runQuery(event, request, { latitude, longitude, city: detectCity(address) })
    } else {
      // 沒有先選擇查詢項目（或已逾時）就傳位置
      askQueryType(event)
    }
  }
})

// 卡片的「重新整理」「用上次的位置」等按鈕：資料裡帶著查詢的位置，不用再傳一次位置
// 公車卡片上點路線：看路線詳細
bot.on('postback', (event) => {
  const refresh = parseRefresh(event.postback.data)
  if (refresh) {
    runQuery(event, refresh.action, refresh.location)
    return
  }
  const route = parseRoute(event.postback.data)
  if (route) {
    showLoading(event)
    commandRoute(event, route)
  }
})

// 伺服器啟動時（例如 Render 休眠後被喚醒）先抓好即時資料：
// 使用者按「用上次的位置」「重新整理」這類不用先輸入指令的按鈕時，第一次查詢不用等抓資料
const warmUp = async () => {
  const started = Date.now()
  await Promise.all([prefetchParking(), prefetchBus(), warmUpTdx()])
  console.log(`即時資料預先載入完成（${((Date.now() - started) / 1000).toFixed(1)} 秒）`)
}

bot.listen('/', process.env.PORT || 3000, () => {
  console.log('機器人啟動')
  warmUp()
})
