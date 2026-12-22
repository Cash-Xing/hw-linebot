import 'dotenv/config'
import linebot from 'linebot'
import commandParking from './commands/parking.js'
import { prefetchParking, TREND_POLL_MS } from './sources/parkingOpenData.js'
import commandBus from './commands/bus.js'
import { prefetchBus } from './sources/busOpenData.js'
import commandStreet from './commands/street.js'
import commandRoute, { commandLine } from './commands/route.js'
import {
  askLocation,
  askQueryType,
  expectLocation,
  lastLocation,
  peekLocationRequest,
  rememberLocation,
  takeLocationRequest,
} from './utils/locationRequest.js'
import {
  parseRefresh,
  parseRoute,
  quickReplyItem,
  refreshAction,
  retryReply,
  routeAction,
} from './utils/refresh.js'
import { prepareEvent, withDeadline } from './utils/reply.js'
import { addHealthCheck, keepAwake, keepAwakeUrl } from './utils/keepAwake.js'
import { detectCity, warmUpTdx } from './utils/tdx.js'
import { showLoading } from './utils/loading.js'
import { geocode, MAX_QUERY_LENGTH, OSM_ATTRIBUTION } from './utils/geocode.js'
import {
  cleanPlace,
  greetingOf,
  guessPlace,
  isHelpRequest,
  parseQuickQuery,
} from './utils/quickQuery.js'
import templateGreeting from './templates/greeting.js'
import { templatePlaceChoice, templateUnknown } from './templates/fallback.js'
import templateHelp from './templates/help.js'
import { parseRouteQuery } from './utils/routeQuery.js'

const bot = linebot({
  channelId: process.env.CHANNEL_ID,
  channelSecret: process.env.CHANNEL_SECRET,
  channelAccessToken: process.env.CHANNEL_ACCESS_TOKEN,
})

// linebot 套件在請求沒有 X-Line-Signature 標頭時會直接拋錯，讓整個伺服器停止
// 沒有簽章就當作驗證失敗，回應 400
const verify = bot.verify.bind(bot)
bot.verify = (rawBody, signature) => typeof signature === 'string' && verify(rawBody, signature)

// 漏掉處理的錯誤只記錄下來，不讓整個機器人停止（重新啟動會清掉記憶體裡的資料）
process.on('unhandledRejection', (error) => console.error('沒有處理到的錯誤', error))

// line 是直接查某條公車路線（例如輸入「307」）；motor 是機車停車場（和汽車停車場共用查詢）
const commands = {
  parking: commandParking,
  motor: (event, location) => commandParking(event, { ...location, vehicle: 'motor' }),
  bus: commandBus,
  street: commandStreet,
  line: commandLine,
}
const prompts = {
  parking: '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的汽車停車場',
  motor:
    '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的機車停車場（目前只有臺北市、新北市）',
  bus: '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的公車站牌',
  street: '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的路邊停車格',
}
const prefetch = {
  parking: prefetchParking,
  motor: prefetchParking,
  bus: prefetchBus,
  street: () => {},
  line: prefetchBus,
}

// 查詢太久（例如伺服器剛從休眠醒來、資料來源更新中）時，先回覆這段話，避免超過 LINE 的回覆期限
// 查詢會在背景跑完並存進快取，所以馬上再查一次通常就很快
const SLOW_TEXT = '這次查詢比較久（機器人剛醒來或資料正在更新），請按「再查一次」'

// 先顯示載入中動畫、記住這次的位置，再查詢
// note 是要放在查詢結果前面的說明文字（用地名查詢時，說明找到的是哪個地點）
const runQuery = (event, kind, location, note) => {
  showLoading(event)
  rememberLocation(event.source.userId, location)
  const target = note
    ? { ...event, reply: (message) => event.reply([note, ...[].concat(message)]) }
    : event
  const guarded = withDeadline(target, retryReply(SLOW_TEXT, kind, location))
  Promise.resolve(commands[kind](guarded, location))
    .catch((error) => console.error(error))
    .finally(guarded.finish)
}

// 地名有好幾個地點時（例如「新光三越」有好幾家分店），列出來請使用者選，點了直接查詢
// 仍然在等使用者傳位置：也可以改傳位置，或換個地名
const PLACE_KINDS = {
  parking: '停車場',
  motor: '機車停車場',
  bus: '公車站牌',
  street: '路邊停車格',
  line: '公車站牌',
}
const MAX_LABEL = 20
const askPlace = async (event, kind, text, places, extra) => {
  expectLocation(event.source.userId, kind, extra)
  const lines = places.map((place, i) => {
    return `${i + 1}. ${place.label}${place.kind ? `・${place.kind}` : ''}`
  })
  const target = extra.route ? `經過 ${extra.route} 的站牌` : PLACE_KINDS[kind]
  const items = places.map((place, i) => {
    // 按鈕文字最多 20 字，例如「1. 新光三越・士林區」
    const label = `${i + 1}. ${place.name}${place.district ? `・${place.district}` : ''}`
    const { latitude, longitude, city } = place
    const action = refreshAction(
      kind,
      { latitude, longitude, city, route: extra.route, sort: extra.sort },
      `查詢「${place.label}」附近的${target}`,
      label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1)}…` : label,
    )
    return quickReplyItem(action)
  })
  items.push({ type: 'action', action: { type: 'location', label: '傳送位置' } })
  await event.reply({
    type: 'text',
    text: [`「${text}」找到好幾個地點，要查哪一個？`, ...lines, OSM_ATTRIBUTION].join('\n'),
    quickReply: { items },
  })
}

// 使用者在等待傳位置時輸入文字，當作地名查詢
// extra 是查詢的其他條件，例如 { route: '307' }、{ sort: 'cheap' }
const searchPlace = async (event, kind, text, extra = {}) => {
  if (text.length > MAX_QUERY_LENGTH) {
    await askLocation(
      event,
      kind,
      `地名太長了，請輸入 ${MAX_QUERY_LENGTH} 字以內的地名，或傳送你的位置`,
      extra,
    )
    return
  }
  showLoading(event)
  try {
    const places = await geocode(text)
    if (places.length === 0) {
      await askLocation(
        event,
        kind,
        `找不到「${text}」，請換個說法（例如：車站、地標、路名），或傳送你的位置`,
        extra,
      )
      return
    }
    if (places.length > 1) {
      await askPlace(event, kind, text, places, extra)
      return
    }
    takeLocationRequest(event.source.userId)
    const { latitude, longitude, label, city } = places[0]
    runQuery(
      event,
      kind,
      { latitude, longitude, city, route: extra.route, sort: extra.sort },
      `以「${label}」附近查詢\n${OSM_ATTRIBUTION}`,
    )
  } catch (error) {
    // 地名查詢服務出錯或暫停使用時，仍然可以傳送位置查詢
    console.error('地名查詢失敗', error.response?.status ?? error.message)
    await askLocation(event, kind, '地名查詢暫時無法使用，請傳送你的位置', extra).catch(() => {})
  }
}

// 指定公車路線：「台北101 307」查台北101 附近經過 307 的站牌；
// 只有「307」時用上次的位置直接看路線詳細，沒有上次的位置就請使用者傳位置
const searchRoute = (event, { route, place }) => {
  const userId = event.source.userId
  if (place) {
    takeLocationRequest(userId)
    searchPlace(event, 'bus', place, { route })
    return
  }
  const location = lastLocation(userId)
  if (location) {
    // 位置可能已經不是現在的位置，接下來傳位置的話用新的位置再查一次
    expectLocation(userId, 'line', { route })
    runQuery(
      event,
      'line',
      { ...location, route, offerLocation: true },
      `用你上次查詢的位置，找最近的 ${route} 站牌`,
    )
    return
  }
  askLocation(
    event,
    'line',
    `請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找最近的 ${route} 站牌`,
    { route },
  )
  prefetchBus()
}

bot.on('message', (event) => {
  prepareEvent(event)
  if (event.message.type === 'text') {
    // 舊名稱「附近停車場」「附近公車」也接受，聊天紀錄裡舊的按鈕仍然可以用
    const text = event.message.text.trim()
    const greeting = greetingOf(text)
    if (text === '查詢附近汽車停車場' || text === '附近停車場') {
      askLocation(event, 'parking', prompts.parking)
      // 使用者在地圖上選位置的這段時間，先在背景抓即時資料，回覆會比較快
      prefetchParking()
    } else if (text === '查詢附近機車停車場' || text === '附近機車停車場') {
      askLocation(event, 'motor', prompts.motor)
      prefetchParking()
    } else if (text === '查詢附近公車' || text === '附近公車') {
      askLocation(event, 'bus', prompts.bus)
      prefetchBus()
    } else if (isHelpRequest(text)) {
      event.reply(templateHelp()).catch((error) => console.error(error))
    } else if (greeting) {
      // 打招呼、道謝、道別：只在一對一聊天時回覆，群組裡大家互相打招呼時不插話
      // 也不會被當成地名查詢（例如請使用者傳位置之後回了一句「謝謝」）
      if (event.source.type === 'user') {
        event.reply(templateGreeting(greeting)).catch((error) => console.error(error))
      }
    } else if (text) {
      // 指定公車路線，例如「307」「台北101 307」
      const line = parseRouteQuery(text)
      if (line) {
        searchRoute(event, line)
        return
      }
      // 一句話查詢，例如「台北101 停車場」；只有關鍵字（例如「公車」）時請使用者傳位置
      // 句子裡有「便宜」「有空位」時，直接用那種排序
      const quick = parseQuickQuery(text)
      const extra = quick?.sort ? { sort: quick.sort } : {}
      if (quick?.place) {
        takeLocationRequest(event.source.userId)
        searchPlace(event, quick.kind, quick.place, extra)
        return
      }
      if (quick) {
        askLocation(event, quick.kind, prompts[quick.kind], extra)
        prefetch[quick.kind]()
        return
      }
      // 輸入查詢指令後打的字當作地名（先拿掉「我在」「在哪」這類贅字）
      const request = peekLocationRequest(event.source.userId)
      if (request) {
        searchPlace(event, request.kind, cleanPlace(text), {
          route: request.route,
          sort: request.sort,
        })
        return
      }
      // 看不懂的文字：一對一聊天時，像地名的就問要查什麼，其他的回覆能查什麼；群組裡不插話
      if (event.source.type === 'user') {
        const place = guessPlace(text)
        event
          .reply(place ? templatePlaceChoice(place) : templateUnknown())
          .catch((error) => console.error(error))
      }
    }
  } else if (event.message.type === 'location') {
    const request = takeLocationRequest(event.source.userId)
    if (request) {
      // 從位置訊息的地址判斷縣市，雙北以外要改查 TDX 的資料
      const { latitude, longitude, address } = event.message
      runQuery(event, request.kind, {
        latitude,
        longitude,
        city: detectCity(address),
        route: request.route,
        sort: request.sort,
      })
    } else {
      // 沒有先選擇查詢項目（或已逾時）就傳位置
      askQueryType(event)
    }
  } else if (event.source.type === 'user') {
    // 貼圖、圖片、影片、語音、檔案：看不懂，一對一聊天時回覆能查什麼；群組裡不插話
    // 正在等使用者傳位置的話不清掉，回覆後仍然可以傳位置或打地名
    event.reply(templateUnknown()).catch((error) => console.error(error))
  }
})

// 加入好友（或解除封鎖）時，先介紹怎麼用
bot.on('follow', (event) => {
  prepareEvent(event)
  event.reply(templateHelp()).catch((error) => console.error(error))
})

// 卡片的「重新整理」「用上次的位置」等按鈕：資料裡帶著查詢的位置，不用再傳一次位置
// 公車卡片上點路線：看路線詳細
bot.on('postback', (event) => {
  prepareEvent(event)
  const refresh = parseRefresh(event.postback.data)
  if (refresh) {
    // 已經查詢了（例如從好幾個地點裡選了一個），不再把接下來打的字當成地名
    takeLocationRequest(event.source.userId)
    runQuery(event, refresh.action, refresh.location)
    return
  }
  const route = parseRoute(event.postback.data)
  if (route) {
    showLoading(event)
    const retry = {
      type: 'text',
      text: SLOW_TEXT,
      quickReply: { items: [quickReplyItem(routeAction(route, '再查一次', '再查一次'))] },
    }
    const guarded = withDeadline(event, retry)
    commandRoute(guarded, route)
      .catch((error) => console.error(error))
      .finally(guarded.finish)
  }
})

// 伺服器啟動時（例如部署新版本、Render 休眠後被喚醒）先抓好即時資料：
// 使用者按「用上次的位置」「重新整理」這類不用先輸入指令的按鈕時，第一次查詢不用等抓資料
const warmUp = async () => {
  const started = Date.now()
  await Promise.all([prefetchParking(), prefetchBus(), warmUpTdx()])
  console.log(`即時資料預先載入完成（${((Date.now() - started) / 1000).toFixed(1)} 秒）`)
}

const server = bot.listen('/', process.env.PORT || 3000, () => {
  console.log('機器人啟動')
  warmUp()
  // 伺服器醒著時定時抓雙北的剩餘車位，累積「N 分鐘內少了幾格」的空位變化
  // （這是往外抓資料，不會讓 Render 保持清醒；保持清醒靠下面的 keepAwake）
  setInterval(() => prefetchParking(), TREND_POLL_MS).unref()
})
// GET /health：確認伺服器醒著、部署的是哪個版本；在 Render 上每 10 分鐘連一次自己，不讓免費方案休眠
addHealthCheck(server)
keepAwake(keepAwakeUrl())
