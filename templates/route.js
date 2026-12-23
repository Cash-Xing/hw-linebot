import { formatTime } from '../utils/format.js'
import { routeAction } from '../utils/refresh.js'
import { bigButton, etaPill } from './bus.js'
import tdxCredit from './tdxCredit.js'
import { cardHeader, panel, scaledText, THEMES } from './theme.js'

const THEME = THEMES.bus
const GRAY = '#616161'

// 路線詳細：使用者所在的站之前的幾站與之後的幾站，標出公車的位置
// value 是 { route, destination, headline, rows, hiddenBefore, at, source }
// rows 是 [{ name, eta, seconds 或 status, isCurrent, hasBus }]
const stopRow = (row) => {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    alignItems: 'center',
    paddingAll: '6px',
    cornerRadius: 'md',
    // 使用者所在的站：白底加框，一眼就找得到
    ...(row.isCurrent
      ? { backgroundColor: '#FFFFFF', borderWidth: '2px', borderColor: THEME.strong }
      : {}),
    contents: [
      // 公車正在開往這一站
      scaledText(row.hasBus ? '🚌' : '・', { size: 'md', flex: 0, color: GRAY, wrap: false }),
      scaledText(row.isCurrent ? `${row.name}（你在這站）` : row.name, {
        size: 'md',
        flex: 1,
        weight: row.isCurrent ? 'bold' : 'regular',
        color: row.isAfter ? GRAY : '#212121',
      }),
      ...(row.eta ? [etaPill(row)] : []),
    ],
  }
}

export default (value, params) => {
  const title = [value.route, value.destination ? `往 ${value.destination}` : ''].join(' ').trim()
  const rows = value.rows.map(stopRow)
  if (value.hiddenBefore > 0) {
    // 車子還在沒有列出來的站：說清楚，不然使用者會一直找 🚌
    const isRunning = value.rows.some((row) => row.isCurrent && row.eta && !row.status)
    const isBusShown = value.rows.some((row) => row.hasBus && !row.isAfter)
    rows.unshift(
      isRunning && !isBusShown
        ? scaledText(`🚌 車子還在更前面（前面還有 ${value.hiddenBefore} 站）`, {
            size: 'md',
            color: '#212121',
          })
        : scaledText(`⋯ 前面還有 ${value.hiddenBefore} 站`, { size: 'sm', color: GRAY }),
    )
  }

  return {
    type: 'bubble',
    header: cardHeader(THEME, title, '車子到哪了', null, { large: true }),
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '16px',
      paddingTop: '12px',
      paddingBottom: '6px',
      contents: [
        scaledText(value.headline, { weight: 'bold', size: 'lg', color: '#212121' }),
        // 首末班時間（只有雙北的路線有）
        ...(value.times
          ? [
              scaledText(
                [
                  value.times.first ? `首班 ${value.times.first}` : '',
                  value.times.last ? `末班 ${value.times.last}` : '',
                ]
                  .filter(Boolean)
                  .join('・')
                  .concat(`（${value.times.label}）`),
                { size: 'sm', color: GRAY, margin: 'sm' },
              ),
            ]
          : []),
        panel(THEME, rows, { margin: 'md', spacing: 'xs', paddingAll: '8px' }),
        scaledText('🚌 是公車正在開往的站', { size: 'sm', color: GRAY, margin: 'md' }),
        scaledText(`到站時間更新於 ${formatTime(value.at)}`, {
          size: 'sm',
          color: GRAY,
          margin: 'sm',
        }),
        ...(value.source === 'tdx' ? [tdxCredit()] : []),
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      contents: [bigButton(routeAction(params, `重新整理 ${title}`, '再查一次'), true)],
    },
  }
}
