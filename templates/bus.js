import { formatDistanceWalk, formatTime } from '../utils/format.js'
import { refreshAction, routeAction } from '../utils/refresh.js'
import { coords, shareUri } from '../utils/share.js'
import tdxCredit from './tdxCredit.js'
import { cardHeader, panel, THEMES } from './theme.js'

const THEME = THEMES.bus
// 次要文字的灰色，在白底與標籤的淺灰底上都看得清楚
const GRAY = '#616161'
// 站牌卡片的到站標籤用固定寬度，放得下四個字（末班已過）；每列一樣寬，路線與方向才會對齊
const PILL_WIDTH = '64px'

// 到站時間的標籤顏色：進站中（紅底白字）、5 分鐘內（黃底黑字）、其他（藍底白字）；
// 用實色底，在淡橘色的區塊上才顯眼。其他用藍色不用綠色，紅綠色弱的人也分得出來
// 沒有班次的路線（尚未發車、末班已過等）維持淺灰色，和在路上的班次區分
const etaStyle = (bus) => {
  if (bus.status) return { color: GRAY, background: '#F5F5F5' }
  const { seconds } = bus
  if (seconds < 60) return { color: '#FFFFFF', background: '#D32F2F' }
  // 和顯示的文字（utils/busPosition.js 的 etaText）一樣四捨五入到分鐘，「5 分」才會一律是黃色
  if (Math.round(seconds / 60) <= 5) return { color: '#212121', background: '#FFC107' }
  return { color: '#FFFFFF', background: '#1565C0' }
}

// width 是固定寬度，沒有給就跟著文字的長度
export const etaPill = (bus, width = null) => {
  const { color, background } = etaStyle(bus)
  return {
    type: 'box',
    layout: 'vertical',
    flex: 0,
    backgroundColor: background,
    cornerRadius: 'xxl',
    // 固定寬度時文字置中，不用左右留白（每列少一點資料，「看全部路線」才不會超過 30 KB）
    ...(width ? { width } : { paddingStart: '8px', paddingEnd: '8px' }),
    paddingTop: '2px',
    paddingBottom: '2px',
    contents: [{ type: 'text', text: bus.eta, color, size: 'xs', weight: 'bold', align: 'center' }],
  }
}

// 點一下可以看這條路線的詳細（車子現在在哪、還有幾站）
const busRow = (bus) => {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    alignItems: 'center',
    paddingTop: '8px',
    paddingBottom: '8px',
    ...(bus.detail
      ? {
          action: routeAction(bus.detail, `查看 ${bus.route} ${bus.destination}`.trim()),
        }
      : {}),
    contents: [
      {
        type: 'text',
        text: bus.route,
        weight: 'bold',
        size: 'sm',
        flex: 3,
        wrap: true,
        // 在路上的路線用主題色，沒有班次的路線用灰色
        color: bus.status ? GRAY : THEME.strong,
      },
      {
        type: 'text',
        text: bus.destination || '方向未提供',
        color: bus.status ? GRAY : '#424242',
        size: 'sm',
        flex: 5,
        wrap: true,
      },
      etaPill(bus, PILL_WIDTH),
    ],
  }
}

// 路線清單：標題列（左邊「到站時間」、右邊在路上的班車數）與每一列之間用細線隔開
const busList = (value) => {
  const heading = {
    type: 'box',
    layout: 'horizontal',
    margin: 'lg',
    paddingBottom: '6px',
    contents: [
      { type: 'text', text: '到站時間', size: 'xs', weight: 'bold', color: '#424242', flex: 0 },
      ...(value.count > 0
        ? [
            {
              type: 'text',
              text: `共 ${value.count} 班車在路上`,
              size: 'xs',
              color: GRAY,
              align: 'end',
            },
          ]
        : []),
    ],
  }
  const line = { type: 'separator' }
  return [heading, ...value.buses.flatMap((bus) => [line, busRow(bus)]), line]
}

// 分享的文字：站牌名稱、經過的路線與位置連結（到站時間變得快，不分享）
const shareText = (value) => {
  const routes = [...new Set(value.buses.map((bus) => bus.route))].join('、')
  return shareUri([
    { text: `🚏 ${value.name}（公車站牌）` },
    { text: value.address, optional: true },
    { text: routes ? `路線：${routes}` : '', optional: true },
    { text: `位置：https://www.google.com/maps/search/?api=1&query=${coords(value)}` },
  ])
}

// 卡片只列出前幾筆時，下面多一個「看全部 N 條路線」按鈕，只看這個站牌的全部路線
// 已經在看全部路線、或指定了路線（只列出那條路線）時不顯示
const allRoutesButton = (value, location) => {
  if (!value.hidden || !value.key || location.stop || location.route) return []
  return [
    {
      type: 'button',
      style: 'link',
      height: 'sm',
      color: THEME.strong,
      action: refreshAction(
        'bus',
        { ...location, stop: value.key },
        `看「${value.name}」的全部路線`,
        `看全部 ${value.routeCount} 條路線`,
      ),
    },
  ]
}

// location 是使用者查詢的位置，給「重新整理」重新查詢用；etaAt 是到站資料的時間（第一次看到這份內容的時間）
export default (value, { location, etaAt }) => {
  const buses =
    value.buses.length > 0
      ? busList(value)
      : [
          panel(
            THEME,
            [
              {
                type: 'text',
                text: '目前沒有這個站牌的到站資訊',
                color: GRAY,
                size: 'sm',
                wrap: true,
              },
            ],
            { margin: 'lg' },
          ),
        ]

  return {
    type: 'bubble',
    header: cardHeader(THEME, '公車站牌', formatDistanceWalk(value.distance), shareText(value)),
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '16px',
      paddingBottom: '8px',
      contents: [
        {
          type: 'text',
          text: value.name,
          weight: 'bold',
          size: 'lg',
          wrap: true,
          color: '#212121',
        },
        ...(value.address
          ? [
              {
                type: 'text',
                text: value.address,
                color: GRAY,
                size: 'xs',
                margin: 'xs',
                wrap: true,
              },
            ]
          : []),
        ...buses,
        ...allRoutesButton(value, location),
        {
          type: 'text',
          // 提示可以點路線
          text: `到站時間更新於 ${formatTime(etaAt)}${value.buses.length > 0 ? '・點路線看詳細' : ''}`,
          size: 'xxs',
          color: GRAY,
          margin: 'md',
        },
        ...(value.source === 'tdx' ? [tdxCredit()] : []),
      ],
    },
    footer: {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'uri',
            label: '站牌位置',
            uri: `https://www.google.com/maps/search/?api=1&query=${value.lat},${value.lng}`,
          },
        },
        {
          type: 'button',
          style: 'primary',
          color: THEME.strong,
          height: 'sm',
          action: refreshAction(
            'bus',
            location,
            location.stop ? `重新整理「${value.name}」的全部路線` : '重新整理附近公車',
          ),
        },
      ],
    },
  }
}
