// 附近路邊停車格：交通部 TDX 的路邊停車路段（資料的抓法見 sources/parkingTdx.js）
import { altText, formatDistance } from '../utils/format.js'
import { quickReplyItem, refreshAction } from '../utils/refresh.js'
import templateParking, { parkingStatus } from '../templates/parking.js'
import { cityName, tdxUnavailableText } from '../utils/tdx.js'
import { hasStreetData, loadStreetSegments } from '../sources/parkingTdx.js'

const NEARBY_KM = 1
const SHOW_SEGMENTS = 5

const isFull = (segment) => segment.available !== null && Number(segment.available) === 0

// 通知與聊天列表的預覽文字，例如「建國路（120 公尺）剩 3 格」
const summary = (segments) => {
  return segments
    .map((segment) => {
      const status = parkingStatus(segment.available, segment.total)
      const spaces =
        segment.available === null || Number(segment.available) === 0
          ? status.text
          : `剩 ${segment.available} 格`
      return `${segment.name}（${formatDistance(segment.distance)}）${spaces}`
    })
    .join('、')
}

// 回到汽車停車場的按鈕
const backItems = (query) => [
  quickReplyItem(
    refreshAction(
      'parking',
      { ...query, radius: null, sort: null },
      '查詢附近汽車停車場',
      '汽車停車場',
    ),
  ),
]

// query 是 { latitude, longitude, city }
export default async (event, query) => {
  try {
    const { city } = query
    if (!hasStreetData(city)) {
      await event.reply(
        city
          ? `${cityName(city)}沒有提供路邊停車格的資料`
          : '無法判斷這個位置所在的縣市，查不到路邊停車格',
      )
      return
    }

    // 最近的路段（剩餘車位抓不到時仍然列出，顯示「無即時資料」），有空位的排前面
    const nearest = (await loadStreetSegments(city, query, NEARBY_KM))
      .sort((a, b) => isFull(a) - isFull(b) || a.distance - b.distance)
      .slice(0, SHOW_SEGMENTS)

    if (nearest.length === 0) {
      await event.reply({
        type: 'text',
        text: `附近 ${NEARBY_KM} 公里內查無路邊停車格`,
        quickReply: { items: backItems(query) },
      })
      return
    }

    await event.reply({
      type: 'flex',
      altText: altText(`附近路邊停車格：${summary(nearest)}`),
      contents: {
        type: 'carousel',
        contents: nearest.map((segment) => templateParking(segment, query, 'street')),
      },
      quickReply: { items: backItems(query) },
    })
  } catch (error) {
    console.error(`${cityName(query.city)}路邊停車格資料抓取失敗`, error.message)
    await event.reply(tdxUnavailableText('路邊停車格資料', error)).catch(() => {})
  }
}
