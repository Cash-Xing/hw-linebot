import { etaText, loadRouteDetail } from './bus.js'
import { altText } from '../utils/format.js'
import { tdxUnavailableText, TdxUnavailableError } from '../utils/tdx.js'
import templateRoute from '../templates/route.js'

// 路線詳細：使用者在公車卡片上點某條路線時，顯示這條路線的公車現在在哪、還有幾站到
// 列出所在站之前最多 BEFORE_STOPS 站、之後 AFTER_STOPS 站
const BEFORE_STOPS = 8
const AFTER_STOPS = 2

const isRunning = (row) => Number.isFinite(row.seconds) && row.seconds >= 0

// 找出公車的位置：到站時間往下游應該越來越長，如果某一站比前一站短（或前一站沒有車），
// 代表有一班車正開往這一站
const markBuses = (rows) => {
  return rows.map((row, i) => {
    const previous = rows[i - 1]
    const hasBus =
      isRunning(row) && (!previous || !isRunning(previous) || previous.seconds > row.seconds)
    return { ...row, hasBus }
  })
}

// 下一班車還有幾站到使用者所在的站
const headlineOf = (rows, current) => {
  const here = rows[current]
  if (!isRunning(here))
    return here.status?.text ? `這站目前${here.status.text}` : '目前沒有車在路上'
  let busAt = current
  while (busAt > 0 && !rows[busAt].hasBus) busAt -= 1
  // 進站中（1 分鐘內）的車算在那一站，其他的車在前一站與那一站之間
  const stops = rows[busAt].seconds < 60 ? current - busAt : current - busAt + 1
  if (here.seconds < 60) return '下一班進站中'
  return `下一班約 ${Math.round(here.seconds / 60)} 分到，還有 ${Math.max(stops, 1)} 站`
}

// params 是 { area, route, dir, stop, sub }，已經檢查過格式
export default async (event, params) => {
  try {
    const detail = await loadRouteDetail(params)
    const current = detail?.rows.findIndex((row) => row.id === params.stop) ?? -1
    if (!detail || current === -1) {
      await event.reply('查不到這條路線的資料，請重新查詢附近公車')
      return
    }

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
    await event.reply({
      type: 'flex',
      altText: altText(`${title}：${headline}`),
      contents: templateRoute({ ...detail, headline, rows: shown, hiddenBefore: start }, params),
    })
  } catch (error) {
    console.error('路線詳細查詢失敗', error.message)
    const text =
      error instanceof TdxUnavailableError
        ? tdxUnavailableText('路線資料', error)
        : '路線資料暫時無法取得，請稍後再試'
    await event.reply(text).catch(() => {})
  }
}
