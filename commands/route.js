import { findRouteStops, LINE_KM, loadRouteDetail, suggestRoutes } from '../sources/busRoutes.js'
import { quickReplyItem, refreshAction } from '../utils/refresh.js'
import { normalizeRoute } from '../utils/routeQuery.js'
import { etaText, headlineOf, isRunning, markBuses } from '../utils/busPosition.js'
import { altText } from '../utils/format.js'
import { tdxUnavailableText, TdxUnavailableError } from '../utils/tdx.js'
import templateRoute from '../templates/route.js'

// 路線詳細：使用者在公車卡片上點某條路線時，顯示這條路線的公車現在在哪、還有幾站到
// 列出所在站之前最多 BEFORE_STOPS 站、之後 AFTER_STOPS 站
const BEFORE_STOPS = 5
const AFTER_STOPS = 1

// 路線詳細的卡片：回傳 { summary, bubble }；查不到這條路線時回傳 null，抓資料失敗時丟出錯誤
// params 是 { area, route, dir, stop, sub }，已經檢查過格式
const routeBubble = async (params) => {
  const detail = await loadRouteDetail(params)
  const current = detail?.rows.findIndex((row) => row.id === params.stop) ?? -1
  if (!detail || current === -1) return null

  // 扣掉抓取後經過的時間
  const elapsed = Math.round((Date.now() - detail.at) / 1000)
  const rows = markBuses(
    detail.rows.map((row) => ({
      ...row,
      seconds: Number.isFinite(row.seconds) ? row.seconds - elapsed : undefined,
    })),
  )
  const start = Math.max(0, current - BEFORE_STOPS)
  const shown = rows.slice(start, current + AFTER_STOPS + 1).map((row, i) => {
    const index = start + i
    let eta = ''
    if (isRunning(row)) eta = etaText(row.seconds)
    else if (row.status) eta = row.status.text
    return {
      ...row,
      eta,
      // etaPill 用 status 判斷要不要變淡
      status: isRunning(row) ? undefined : row.status?.text,
      isCurrent: index === current,
      isAfter: index > current,
    }
  })

  const headline = headlineOf(rows, current)
  const title = [detail.route, detail.destination ? `往 ${detail.destination}` : '']
    .join(' ')
    .trim()
  return {
    summary: `${title}：${headline}`,
    bubble: templateRoute({ ...detail, headline, rows: shown, hiddenBefore: start }, params),
  }
}

const errorText = (what, error) => {
  return error instanceof TdxUnavailableError
    ? tdxUnavailableText(what, error)
    : `${what}暫時無法取得，請稍後再試`
}

// 公車卡片上點路線：看路線詳細
export default async (event, params) => {
  try {
    const result = await routeBubble(params)
    if (!result) {
      await event.reply('查不到這條路線的資料，請重新查詢附近公車')
      return
    }
    await event.reply({ type: 'flex', altText: altText(result.summary), contents: result.bubble })
  } catch (error) {
    console.error('路線詳細查詢失敗', error.message)
    await event.reply(errorText('路線資料', error)).catch(() => {})
  }
}

// 直接查路線（例如輸入「307」）：離使用者最近、經過這條路線的站，每個方向一張路線詳細
// query 是 { latitude, longitude, city, route, offerLocation }
// offerLocation 是用上次的位置查詢時，多一個「傳送目前位置」按鈕
export const commandLine = async (event, query) => {
  const name = normalizeRoute(query.route)
  const items = [
    quickReplyItem(
      refreshAction(
        'bus',
        { ...query, route: name },
        `查詢附近經過 ${name} 的站牌`,
        `附近的 ${name} 站牌`,
      ),
    ),
  ]
  if (query.offerLocation) {
    items.unshift({ type: 'action', action: { type: 'location', label: '傳送目前位置' } })
  }
  try {
    const { stops, error } = await findRouteStops(query)
    const results = (await Promise.all(stops.map(routeBubble))).filter(Boolean)
    if (results.length === 0) {
      // 建議名稱相近的路線，點了直接查；部分資料抓不到時，仍然建議抓得到的部分
      const suggestions = await suggestRoutes(query, name).catch(() => [])
      const hint = suggestions.length > 0 ? `要找的是不是：${suggestions.join('、')}？` : ''
      let text
      if (error) {
        text = [errorText(`${name} 的路線資料`, error), hint].filter(Boolean).join('\n')
      } else {
        text = `附近 ${LINE_KM} 公里內找不到 ${name} 的站牌，${hint || '請確認路線名稱，或換個位置查詢'}`
      }
      // 3 公里內都找不到，就不放「附近的站牌」按鈕
      const others = [
        ...suggestions.map((value) => {
          return quickReplyItem(
            refreshAction('line', { ...query, route: value }, `查詢 ${value} 路線`, value),
          )
        }),
        ...items.slice(0, -1),
      ]
      await event.reply({
        type: 'text',
        text,
        ...(others.length > 0 ? { quickReply: { items: others } } : {}),
      })
      return
    }
    await event.reply({
      type: 'flex',
      altText: altText(results.map((result) => result.summary).join('；')),
      contents:
        results.length === 1
          ? results[0].bubble
          : { type: 'carousel', contents: results.map((result) => result.bubble) },
      quickReply: { items },
    })
  } catch (error) {
    console.error('路線查詢失敗', error.message)
    await event.reply(errorText(`${name} 的路線資料`, error)).catch(() => {})
  }
}
