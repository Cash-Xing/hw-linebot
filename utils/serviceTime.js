// 停車場的營業時間：解析常見的寫法，判斷現在有沒有營業（單純的計算，方便測試）
//
// 只解析「每天固定時段」的寫法，例如：
//   臺北市「07:00:00-23:00:00」「10:30:00-00:30:00」、新北市「8~22時」「9時30分~22時30分」「18時至隔日6時」
// 有星期、平日假日、臨停月租、收費時段這些條件的寫法（例如「週一至週六 7時至20時」「收費時間：07-20」）
// 不判斷，回傳 null：收費時段以外通常是免費停車，不是不能停，判斷錯了反而會誤導

const DAY_MINUTES = 24 * 60
// 離休息時間這麼近時，提醒「營業到 ○○」
const CLOSING_SOON_MINUTES = 30

// 一個時間：「7」「07:00」「07:00:00」「22時」「9時30分」
const TIME = String.raw`(\d{1,2})(?::(\d{2})(?::\d{2})?|時(?:(\d{1,2})分)?)?`
// 起訖之間：「-」「~」「～」「至」「到」，後面可以有「隔日」「翌日」「凌晨」
const SEPARATOR = String.raw`(?:-|~|～|至|到)(?:隔日|翌日|次日)?(?:凌晨)?`
// 最後可以有括號補充說明，例如「(其他詳如登記證所載)」「(春節假期停止開放)」
const NOTE = String.raw`(?:[(（][^()（）]*[)）])?`
const RANGE = new RegExp(`^${TIME}${SEPARATOR}${TIME}${NOTE}$`)
const ALL_DAY = new RegExp(`^24小時${NOTE}$`)

// 時、分轉成從 0 點起算的分鐘數；不合理的時間回傳 null
const toMinutes = (hour, minute) => {
  const h = Number(hour)
  const m = Number(minute ?? 0)
  if (h > 24 || m > 59 || (h === 24 && m > 0)) return null
  return h * 60 + m
}

const pad = (number) => String(number).padStart(2, '0')
// 分鐘數轉成「07:00」；1440 是「24:00」
export const formatMinutes = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`

// 回傳 { allDay: true }，或 { open, close }（從 0 點起算的分鐘數；close 比 open 小代表營業到隔天）
// 看不懂的寫法回傳 null
export const parseServiceTime = (text) => {
  const value = (text ?? '').replace(/\s+/g, '')
  if (!value) return null
  if (ALL_DAY.test(value)) return { allDay: true }
  const match = RANGE.exec(value)
  if (!match) return null
  const open = toMinutes(match[1], match[2] ?? match[3])
  let close = toMinutes(match[4], match[5] ?? match[6])
  if (open === null || close === null) return null
  // 「06:30-00:00」是營業到午夜
  if (close === 0 && open > 0) close = DAY_MINUTES
  // 「00:00:00-23:59:59」「0~24時」是 24 小時
  if (open === 0 && close >= DAY_MINUTES - 1) return { allDay: true }
  // 起訖相同（例如「8~8時」）看不出是 24 小時還是寫錯，不判斷
  if (open === close) return null
  return { open, close }
}

// 臺灣時間的「從 0 點起算的分鐘數」（伺服器在 Render 是 UTC 時區）
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const taipeiMinutes = (date) => {
  const parts = Object.fromEntries(clock.formatToParts(date).map((part) => [part.type, part.value]))
  return Number(parts.hour) * 60 + Number(parts.minute)
}

// 現在有沒有營業：回傳 { state, opensAt, closesAt }
// state 是 open（營業中）、closing（快休息了）、closed（休息中）；24 小時或看不懂的寫法回傳 null
export const openState = (text, now = new Date()) => {
  const hours = parseServiceTime(text)
  if (!hours || hours.allDay) return null
  const { open, close } = hours
  const minute = taipeiMinutes(now)
  const isOpen = open < close ? minute >= open && minute < close : minute >= open || minute < close
  const opensAt = formatMinutes(open)
  const closesAt = formatMinutes(close)
  if (!isOpen) return { state: 'closed', opensAt, closesAt }
  const left = (close - minute + DAY_MINUTES) % DAY_MINUTES
  return { state: left <= CLOSING_SOON_MINUTES ? 'closing' : 'open', opensAt, closesAt }
}
