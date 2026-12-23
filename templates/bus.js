import { formatDistanceWalk, formatTime } from '../utils/format.js'
import { hintOf } from '../utils/busPosition.js'
import { refreshAction, routeAction } from '../utils/refresh.js'
import { coords, shareUri } from '../utils/share.js'
import tdxCredit from './tdxCredit.js'
import { cardHeader, panel, scaledText, THEMES } from './theme.js'

// 公車的卡片（這裡與 route.js）以長輩看得清楚為主：字大、顏色深、按鈕大、一次不列太多
const THEME = THEMES.bus
const GRAY = '#616161'

// 到站時間的標籤顏色：進站中（紅）、5 分鐘內（黃）、其他（灰）；
// 沒有班次的路線（尚未發車、末班已過等）底色淡一點、字不加粗，和在路上的班次區分
const etaStyle = (bus) => {
  if (bus.status) return { color: GRAY, background: '#F5F5F5' }
  const { seconds } = bus
  if (seconds < 60) return { color: '#C62828', background: '#FDECEA' }
  if (seconds <= 5 * 60) return { color: '#8A5000', background: '#FFF4E0' }
  return { color: '#424242', background: '#EEEEEE' }
}

export const etaPill = (bus, size = 'sm') => {
  const { color, background } = etaStyle(bus)
  const weight = bus.status ? 'regular' : 'bold'
  return {
    type: 'box',
    layout: 'vertical',
    flex: 0,
    backgroundColor: background,
    cornerRadius: 'xxl',
    paddingStart: '10px',
    paddingEnd: '10px',
    paddingTop: '2px',
    paddingBottom: '2px',
    contents: [scaledText(bus.eta, { color, size, weight, align: 'center', wrap: false })],
  }
}

// 卡片最下面的大按鈕；字體設定很大、放不下時自動縮小
export const bigButton = (action, primary = false) => {
  return {
    type: 'button',
    style: primary ? 'primary' : 'secondary',
    ...(primary ? { color: THEME.strong } : {}),
    height: 'md',
    scaling: true,
    adjustMode: 'shrink-to-fit',
    action,
  }
}

// 看起來像按鈕的一行字（整列都可以點，這裡只是讓人知道可以點）
const trackHint = () => {
  return {
    type: 'box',
    layout: 'vertical',
    margin: 'sm',
    paddingAll: '6px',
    cornerRadius: 'md',
    borderWidth: '1px',
    borderColor: THEME.strong,
    contents: [
      scaledText('看車子到哪了', {
        size: 'md',
        weight: 'bold',
        color: THEME.strong,
        align: 'center',
      }),
    ],
  }
}

const trackAction = (bus) => {
  return bus.detail
    ? { action: routeAction(bus.detail, `查看 ${bus.route} ${bus.destination}`.trim()) }
    : {}
}
// 在路上的路線用主題色，沒有班次的路線用灰色
const routeColor = (bus) => (bus.status ? GRAY : THEME.strong)

// 「看全部路線」的一列：筆數多，為了不超過一張卡片 30 KB 的上限，不放白話提示與「看車子到哪了」
const compactRow = (bus) => {
  return {
    type: 'box',
    layout: 'horizontal',
    alignItems: 'center',
    ...trackAction(bus),
    contents: [
      {
        type: 'box',
        layout: 'vertical',
        contents: [
          scaledText(bus.route, { weight: 'bold', size: 'lg', color: routeColor(bus) }),
          scaledText(bus.destination || '方向未提供'),
        ],
      },
      etaPill(bus, 'md'),
    ],
  }
}

// 一班車兩行：路線與到站時間；往哪裡與白話提示。點一下可以看這條路線的詳細（車子現在在哪、還有幾站）
const busRow = (bus, value) => {
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#FFFFFF',
    cornerRadius: 'md',
    paddingAll: '10px',
    ...trackAction(bus),
    contents: [
      {
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        alignItems: 'center',
        contents: [
          scaledText(bus.route, {
            weight: 'bold',
            size: 'xl',
            flex: 1,
            color: routeColor(bus),
          }),
          etaPill(bus, bus.status ? 'md' : 'xl'),
        ],
      },
      {
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        margin: 'sm',
        contents: [
          scaledText(bus.destination || '方向未提供', { size: 'md', flex: 1, color: '#424242' }),
          ...(bus.status
            ? []
            : [
                scaledText(hintOf(bus.seconds, value.distance), {
                  size: 'md',
                  flex: 0,
                  color: etaStyle(bus).color,
                  wrap: false,
                }),
              ]),
        ],
      },
      // 沒有班次的路線沒有車可以看
      ...(bus.detail && !bus.status ? [trackHint()] : []),
    ],
  }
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
    bigButton(
      refreshAction(
        'bus',
        { ...location, stop: value.key },
        `看「${value.name}」的全部路線`,
        `看全部 ${value.routeCount} 條路線`,
      ),
    ),
  ]
}

// location 是使用者查詢的位置，給「再查一次」重新查詢用；etaAt 是到站資料的時間（第一次看到這份內容的時間）
export default (value, { location, etaAt }) => {
  const isCompact = Boolean(location.stop)
  const buses =
    value.buses.length > 0
      ? value.buses.map((bus) => (isCompact ? compactRow(bus) : busRow(bus, value)))
      : [scaledText('目前沒有這個站牌的到站資訊', { color: GRAY, size: 'md' })]

  return {
    type: 'bubble',
    header: cardHeader(THEME, '公車站牌', formatDistanceWalk(value.distance), shareText(value), {
      large: true,
    }),
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '16px',
      paddingTop: '12px',
      paddingBottom: '6px',
      contents: [
        scaledText(value.name, { weight: 'bold', size: 'xl', color: '#212121' }),
        // 地址有方向（例如「(向西)」），用來分辨馬路兩邊同名的站牌
        ...(value.address
          ? [scaledText(value.address, { color: GRAY, size: 'sm', margin: 'sm' })]
          : []),
        ...(isCompact && value.buses.length > 0
          ? [
              scaledText('點一下路線，看車子到哪了', {
                color: THEME.strong,
                size: 'md',
                margin: 'md',
              }),
            ]
          : []),
        panel(THEME, buses, { margin: 'md', spacing: 'sm', paddingAll: '6px' }),
        scaledText(`到站時間更新於 ${formatTime(etaAt)}`, {
          size: 'sm',
          color: GRAY,
          margin: 'md',
        }),
        ...(value.source === 'tdx' ? [tdxCredit()] : []),
      ],
    },
    // 兩個常用的按鈕並排，卡片才不會太高；按鈕比一般的卡片高一點，比較好按
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'box',
          layout: 'horizontal',
          spacing: 'sm',
          contents: [
            bigButton(
              refreshAction(
                'bus',
                location,
                location.stop ? `重新整理「${value.name}」的全部路線` : '重新整理附近公車',
                '再查一次',
              ),
              true,
            ),
            // 直接打開步行導航，從現在的位置走到站牌
            bigButton({
              type: 'uri',
              label: '帶我走過去',
              uri: `https://www.google.com/maps/dir/?api=1&destination=${coords(value)}&travelmode=walking`,
            }),
          ],
        },
        ...allRoutesButton(value, location),
      ],
    },
  }
}
