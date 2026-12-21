import { formatTime } from '../utils/format.js'
import { routeAction } from '../utils/refresh.js'
import { etaPill, THEME } from './bus.js'
import tdxCredit from './tdxCredit.js'

// 路線詳細：使用者所在的站之前的幾站與之後的幾站，標出公車的位置
// value 是 { route, destination, headline, rows, hiddenBefore, at, source }
// rows 是 [{ name, eta, seconds 或 status, isCurrent, hasBus }]
const stopRow = (row) => {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    alignItems: 'center',
    paddingAll: '4px',
    cornerRadius: 'md',
    ...(row.isCurrent ? { backgroundColor: '#FFF3E0' } : {}),
    contents: [
      // 公車正在開往這一站
      { type: 'text', text: row.hasBus ? '🚌' : '・', size: 'sm', flex: 0, color: '#BBBBBB' },
      {
        type: 'text',
        text: row.isCurrent ? `${row.name}（你在這站）` : row.name,
        size: 'sm',
        flex: 1,
        wrap: true,
        weight: row.isCurrent ? 'bold' : 'regular',
        color: row.isAfter ? '#AAAAAA' : '#333333',
      },
      ...(row.eta ? [etaPill(row)] : []),
    ],
  }
}

export default (value, params) => {
  const title = [value.route, value.destination ? `往 ${value.destination}` : ''].join(' ').trim()
  const rows = value.rows.map(stopRow)
  if (value.hiddenBefore > 0) {
    rows.unshift({
      type: 'text',
      text: `⋯ 前面還有 ${value.hiddenBefore} 站`,
      size: 'xxs',
      color: '#AAAAAA',
    })
  }

  return {
    type: 'bubble',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: THEME,
      paddingTop: '10px',
      paddingBottom: '10px',
      contents: [
        { type: 'text', text: '路線詳細', color: '#FFFFFF', size: 'xs' },
        { type: 'text', text: title, color: '#FFFFFF', size: 'md', weight: 'bold', wrap: true },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: value.headline, weight: 'bold', size: 'md', wrap: true },
        // 首末班時間（只有雙北的路線有）
        ...(value.times
          ? [
              {
                type: 'text',
                text: [
                  value.times.first ? `首班 ${value.times.first}` : '',
                  value.times.last ? `末班 ${value.times.last}` : '',
                ]
                  .filter(Boolean)
                  .join('・')
                  .concat(`（${value.times.label}）`),
                size: 'xs',
                color: '#888888',
                margin: 'sm',
              },
            ]
          : []),
        { type: 'separator', margin: 'md' },
        { type: 'box', layout: 'vertical', margin: 'md', spacing: 'xs', contents: rows },
        {
          type: 'text',
          text: `到站時間更新於 ${formatTime(value.at)}・🚌 是公車正在開往的站`,
          size: 'xxs',
          color: '#aaaaaa',
          margin: 'lg',
          wrap: true,
        },
        ...(value.source === 'tdx' ? [tdxCredit()] : []),
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: THEME,
          height: 'sm',
          action: routeAction(params, `重新整理 ${title}`, '重新整理'),
        },
      ],
    },
  }
}
