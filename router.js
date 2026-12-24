// 收到 LINE 的事件後，決定交給哪個查詢：文字（指令、一句話查詢、地名、路線）、位置、按鈕、加入好友
// 事件要有 reply（回覆）與 showLoading（顯示載入中動畫），見 utils/line.js 的 connectEvent
// handleEvent 回傳的 Promise 在處理完（回覆後）結束
import commandParking from './commands/parking.js'
import { prefetchParking } from './sources/parkingOpenData.js'
import commandBus from './commands/bus.js'
import { prefetchBus } from './sources/busOpenData.js'
import commandStreet from './commands/street.js'
import commandRoute, { commandLine } from './commands/route.js'
import commandWeather from './commands/weather.js'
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
import { detectCity } from './utils/tdx.js'
import { geocode, MAX_QUERY_LENGTH, OSM_ATTRIBUTION } from './utils/geocode.js'
import { findWorldPlaces } from './utils/worldPlaces.js'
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

// line 是直接查某條公車路線（例如輸入「307」）；motor 是機車停車場（和汽車停車場共用查詢）
const commands = {
  parking: commandParking,
  motor: (event, location) => commandParking(event, { ...location, vehicle: 'motor' }),
  bus: commandBus,
  street: commandStreet,
  line: commandLine,
  weather: commandWeather,
}
export const prompts = {
  parking: '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的汽車停車場',
  motor:
    '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的機車停車場（目前只有臺北市、新北市）',
  bus: '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的公車站牌',
  street: '請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找附近的路邊停車格',
  weather: '請傳送你的位置，或直接輸入城市或地名（例如：台北、東京、紐約），我幫你查天氣',
}
// 使用者在地圖上選位置的這段時間，先在背景抓即時資料，回覆會比較快
const prefetch = {
  parking: prefetchParking,
  motor: prefetchParking,
  bus: prefetchBus,
  street: () => {},
  line: prefetchBus,
  weather: () => {},
}
// 圖文選單的指令；舊名稱「附近停車場」「附近公車」也接受，聊天紀錄裡舊的按鈕仍然可以用
const MENU = new Map([
  ['查詢附近汽車停車場', 'parking'],
  ['附近停車場', 'parking'],
  ['查詢附近機車停車場', 'motor'],
  ['附近機車停車場', 'motor'],
  ['查詢附近公車', 'bus'],
  ['附近公車', 'bus'],
  ['查詢天氣', 'weather'],
])

// 查詢太久（例如伺服器剛從休眠醒來、資料來源更新中）時，先回覆這段話，避免超過 LINE 的回覆期限
// 查詢會在背景跑完並存進快取，所以馬上再查一次通常就很快
export const SLOW_TEXT = '這次查詢比較久（機器人剛醒來或資料正在更新），請按「再查一次」'

const logError = (error) => console.error(error)

// 先顯示載入中動畫、記住這次的位置，再查詢
// note 是要放在查詢結果前面的說明文字（用地名查詢時，說明找到的是哪個地點）
const runQuery = (event, kind, location, note) => {
  event.showLoading()
  // 查天氣的地方常常不是使用者在的地方（例如國外），不當成「上次的位置」
  if (kind !== 'weather') rememberLocation(event.source.userId, location)
  const target = note
    ? { ...event, reply: (message) => event.reply([note, ...[].concat(message)]) }
    : event
  const guarded = withDeadline(target, retryReply(SLOW_TEXT, kind, location))
  return Promise.resolve(commands[kind](guarded, location)).catch(logError).finally(guarded.finish)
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
// 用找到的地點查詢時要帶的資料；天氣的卡片上會顯示地名
const placeQuery = (kind, place, extra) => {
  const { latitude, longitude, city, name, area, osm } = place
  if (kind === 'weather') return { latitude, longitude, name, area, osm }
  return { latitude, longitude, city, route: extra.route, sort: extra.sort }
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
    const action = refreshAction(
      kind,
      placeQuery(kind, place, extra),
      kind === 'weather' ? `查詢「${place.label}」的天氣` : `查詢「${place.label}」附近的${target}`,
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

// 用地名查詢（輸入查詢指令後打的字、一句話查詢裡的地名）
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
  event.showLoading()
  try {
    const isWeather = kind === 'weather'
    const places = await (isWeather ? findWorldPlaces(text) : geocode(text))
    if (places.length === 0) {
      await askLocation(
        event,
        kind,
        isWeather
          ? `找不到「${text}」這個地方，請輸入城市名稱（例如：東京、紐約；範圍太大的國家查不到），或傳送你的位置`
          : `找不到「${text}」，請換個說法（例如：車站、地標、路名），或傳送你的位置`,
        extra,
      )
      return
    }
    if (places.length > 1) {
      await askPlace(event, kind, text, places, extra)
      return
    }
    takeLocationRequest(event.source.userId)
    // 天氣的卡片上已經有地名與資料來源，不用另外說明
    const note = isWeather ? null : `以「${places[0].label}」附近查詢\n${OSM_ATTRIBUTION}`
    await runQuery(event, kind, placeQuery(kind, places[0], extra), note)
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
    return searchPlace(event, 'bus', place, { route })
  }
  const location = lastLocation(userId)
  if (location) {
    // 位置可能已經不是現在的位置，接下來傳位置的話用新的位置再查一次
    expectLocation(userId, 'line', { route })
    return runQuery(
      event,
      'line',
      { ...location, route, offerLocation: true },
      `用你上次查詢的位置，找最近的 ${route} 站牌`,
    )
  }
  const asked = askLocation(
    event,
    'line',
    `請傳送你的位置，或直接輸入地名（例如：台北101），我幫你找最近的 ${route} 站牌`,
    { route },
  )
  prefetchBus()
  return asked
}

// 打招呼、看不懂的文字這類回覆：只在一對一聊天時回覆，群組裡大家互相聊天時不插話
const replyInPrivate = async (event, message) => {
  if (event.source.type !== 'user') return
  await event.reply(message).catch(logError)
}

const handleText = async (event) => {
  const text = event.message.text.trim()
  const userId = event.source.userId
  if (MENU.has(text)) {
    const kind = MENU.get(text)
    const asked = askLocation(event, kind, prompts[kind])
    prefetch[kind]()
    return asked
  }
  if (isHelpRequest(text)) return event.reply(templateHelp()).catch(logError)
  // 打招呼、道謝、道別：不會被當成地名查詢（例如請使用者傳位置之後回了一句「謝謝」）
  const greeting = greetingOf(text)
  if (greeting) return replyInPrivate(event, templateGreeting(greeting))
  if (!text) return

  // 指定公車路線，例如「307」「台北101 307」
  const line = parseRouteQuery(text)
  if (line) return searchRoute(event, line)

  // 一句話查詢，例如「台北101 停車場」；只有關鍵字（例如「公車」）時請使用者傳位置
  // 句子裡有「便宜」「有空位」時，直接用那種排序
  const quick = parseQuickQuery(text)
  const extra = quick?.sort ? { sort: quick.sort } : {}
  // 群組裡聊到天氣（例如「今天天氣如何」）沒有說地名時不插話，要查可以輸入「查詢天氣」
  if (quick?.kind === 'weather' && !quick.place && event.source.type !== 'user') return
  if (quick?.place) {
    takeLocationRequest(userId)
    return searchPlace(event, quick.kind, quick.place, extra)
  }
  if (quick) {
    const asked = askLocation(event, quick.kind, prompts[quick.kind], extra)
    prefetch[quick.kind]()
    return asked
  }

  // 輸入查詢指令後打的字當作地名（先拿掉「我在」「在哪」這類贅字）
  const request = peekLocationRequest(userId)
  if (request) {
    return searchPlace(event, request.kind, cleanPlace(text), {
      route: request.route,
      sort: request.sort,
    })
  }
  // 看不懂的文字：像地名的就問要查什麼，其他的回覆能查什麼
  const place = guessPlace(text)
  return replyInPrivate(event, place ? templatePlaceChoice(place) : templateUnknown())
}

const handleLocation = (event) => {
  const request = takeLocationRequest(event.source.userId)
  // 沒有先選擇查詢項目（或已逾時）就傳位置
  if (!request) return askQueryType(event)
  // 從位置訊息的地址判斷縣市，雙北以外要改查 TDX 的資料
  const { latitude, longitude, address } = event.message
  return runQuery(event, request.kind, {
    latitude,
    longitude,
    city: detectCity(address),
    route: request.route,
    sort: request.sort,
  })
}

const handleMessage = (event) => {
  if (event.message.type === 'text') return handleText(event)
  if (event.message.type === 'location') return handleLocation(event)
  // 貼圖、圖片、影片、語音、檔案：看不懂，回覆能查什麼
  // 正在等使用者傳位置的話不清掉，回覆後仍然可以傳位置或打地名
  return replyInPrivate(event, templateUnknown())
}

// 卡片的「重新整理」「用上次的位置」等按鈕：資料裡帶著查詢的位置，不用再傳一次位置
// 公車卡片上點路線：看路線詳細
const handlePostback = (event) => {
  const refresh = parseRefresh(event.postback.data)
  if (refresh) {
    // 已經查詢了（例如從好幾個地點裡選了一個），不再把接下來打的字當成地名
    takeLocationRequest(event.source.userId)
    return runQuery(event, refresh.action, refresh.location)
  }
  const route = parseRoute(event.postback.data)
  if (!route) return
  event.showLoading()
  const retry = {
    type: 'text',
    text: SLOW_TEXT,
    quickReply: { items: [quickReplyItem(routeAction(route, '再查一次', '再查一次'))] },
  }
  const guarded = withDeadline(event, retry)
  return commandRoute(guarded, route).catch(logError).finally(guarded.finish)
}

export const handleEvent = async (event) => {
  prepareEvent(event)
  if (event.type === 'message') return handleMessage(event)
  if (event.type === 'postback') return handlePostback(event)
  // 加入好友（或解除封鎖）時，先介紹怎麼用
  if (event.type === 'follow') return event.reply(templateHelp()).catch(logError)
}
