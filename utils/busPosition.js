// 公車到站時間的文字，以及從各站的到站時間推算公車的位置（路線詳細用）
// 這裡都是單純的計算，沒有抓資料，方便測試

import { walkMinutes } from './format.js'

// 1 分鐘內是「進站中」，其他是「N 分鐘」
export const etaText = (seconds) => {
  return seconds < 60 ? '進站中' : `${Math.round(seconds / 60)} 分鐘`
}

// 到站時間的白話提示：告訴使用者現在該做什麼，不用自己拿到站時間和走路時間比
// 站牌在 100 公尺內當作人已經在站牌（手機定位常有幾十公尺的誤差），只看公車還有多久；
// 比較遠時扣掉走過去的時間（和卡片標頭的「步行約 N 分鐘」用同樣的估算）
const AT_STOP_KM = 0.1
const SOON_SECONDS = 5 * 60
const LATER_SECONDS = 15 * 60
export const hintOf = (seconds, km) => {
  if (km >= AT_STOP_KM) {
    const spare = seconds - walkMinutes(km) * 60
    if (spare < 0) return '可能趕不上'
    return spare <= SOON_SECONDS ? '現在出發' : '不用急'
  }
  if (seconds < 60) return '準備上車'
  if (seconds <= SOON_SECONDS) return '快到了'
  return seconds <= LATER_SECONDS ? '再等一下' : '可以先坐一下'
}

// rows 是一條路線依序經過的站 [{ seconds 或 status }]；seconds 是到站秒數
export const isRunning = (row) => Number.isFinite(row.seconds) && row.seconds >= 0

// 找出公車的位置：到站時間往下游應該越來越長，如果某一站比前一站短（或前一站沒有車），
// 代表有一班車正開往這一站
export const markBuses = (rows) => {
  return rows.map((row, i) => {
    const previous = rows[i - 1]
    const hasBus =
      isRunning(row) && (!previous || !isRunning(previous) || previous.seconds > row.seconds)
    return { ...row, hasBus }
  })
}

// 下一班車還有幾站到使用者所在的站
export const headlineOf = (rows, current) => {
  const here = rows[current]
  if (!isRunning(here))
    return here.status?.text ? `這站目前${here.status.text}` : '目前沒有車在路上'
  let busAt = current
  while (busAt > 0 && !rows[busAt].hasBus) busAt -= 1
  // 進站中（1 分鐘內）的車算在那一站，其他的車在前一站與那一站之間
  const stops = rows[busAt].seconds < 60 ? current - busAt : current - busAt + 1
  if (here.seconds < 60) return '下一班進站中'
  return `下一班約 ${Math.round(here.seconds / 60)} 分鐘到，還有 ${Math.max(stops, 1)} 站`
}

// 今天的首末班時間，例如 { first: '05:25', last: '22:30', label: '平日' }；沒有資料時回傳 null
// 週六、週日用假日的時刻；國定假日判斷不出來，當作平日
const weekdayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Taipei',
  weekday: 'short',
})
const clock = (text) => (/^\d{4}$/.test(text ?? '') ? `${text.slice(0, 2)}:${text.slice(2)}` : null)
export const todayTimes = (times, dir, now = new Date()) => {
  if (!times) return null
  const isWeekend = ['Sat', 'Sun'].includes(weekdayFormat.format(now))
  const [first, last] = (isWeekend ? times.holiday : times.weekday)[dir === '0' ? 'go' : 'back']
  if (!clock(first) && !clock(last)) return null
  return { first: clock(first), last: clock(last), label: isWeekend ? '假日' : '平日' }
}
